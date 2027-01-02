import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import type { TokenScope } from "../../mcp/index.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/* Werkzeuge für KI-Assistenten je Recht: Kontakte, Artikel, Aufträge, Belege, Festschreiben anfragen und Links zum Hochladen */

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF`);

describe.skipIf(!testDatabaseUrl)("KI-Assistent: weitere Werkzeuge (Postgres)", () => {
  let t: TestApi;
  let api: typeof import("../index.ts");
  let mcp: typeof import("../../mcp/index.ts");
  let server: typeof import("../../mcp/server.ts");
  let rechnungen: typeof import("../../rechnungen/index.ts");
  let hochladen: typeof import("./upload-links.ts");
  let warten: typeof import("../documents.ts")["drainDocumentBackgroundForTests"];

  beforeAll(async () => {
    t = await testApi();
    [api, mcp, server, rechnungen, hochladen] = await Promise.all([
      import("../index.ts"),
      import("../../mcp/index.ts"),
      import("../../mcp/server.ts"),
      import("../../rechnungen/index.ts"),
      import("./upload-links.ts"),
    ]);
    warten = (await import("../documents.ts")).drainDocumentBackgroundForTests;
  }, 180_000);
  afterAll(async () => {
    await warten?.();
    await t?.sql.end();
  });
  beforeEach(async () => {
    server.resetRateLimitForTests();
    await raeumen(t.sql);
    await testFirma(t.sql);
  });

  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    const request = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const response = await server.handleMcpRequest(request, [...api.ENTWURF_TOOLS, ...api.KI_TOOLS]);
    // biome-ignore lint/suspicious/noExplicitAny: Die Tests greifen in beliebige Antworten
    return (await response.json()) as any;
  }
  /** Ergebnis oder die Meldung der Ablehnung als { fehler } */
  async function ruf(token: string, name: string, args: Record<string, unknown> = {}) {
    const { result, error } = await rpc(token, "tools/call", { name, arguments: args });
    if (error || result.isError) return { fehler: (error?.message ?? result.content[0].text) as string };
    return JSON.parse(result.content[0].text);
  }
  const namen = async (token: string) => ((await rpc(token, "tools/list")).result.tools as { name: string }[]).map((w) => w.name);
  const akteure = async (tabelle: string) => (await t.sql`select distinct actor from audit_log where table_name = ${tabelle}`).map((z) => z.actor as string);
  const kunde = async (token: string, extra = {}) =>
    (await ruf(token, "kontakt_anlegen", { kennung: "k1", name: "Nordwerk GmbH", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", ...extra })) as {
      id: string;
    };

  it("zeigt jedem Recht nur seine Werkzeuge, keines steckt in einem anderen Recht", async () => {
    const GRUPPEN: Partial<Record<TokenScope, string[]>> = {
      "haben:kontakte": ["kontakt_anlegen", "kontakt_aendern"],
      "haben:artikel": ["artikel_anlegen", "artikel_aendern"],
      "haben:auftraege": ["auftragsbestaetigungen", "auftragsbestaetigung_vorbereiten", "lieferschein_entwurf_anlegen", "lieferschein_entwurf_aendern"],
      "haben:belege": ["beleg_ergaenzen", "beleg_upload_link"],
      "haben:entwuerfe": [
        "rechnung_entwurf_anlegen",
        "rechnung_entwurf_aendern",
        "angebot_entwurf_anlegen",
        "angebot_entwurf_aendern",
        "festschreiben_anfragen",
      ],
    };
    const lesend = await namen(await t.token(["haben:lesen"]));
    for (const [scope, erwartet] of Object.entries(GRUPPEN)) {
      const alle = await namen(await t.token([scope as TokenScope]));
      expect(
        alle.filter((name) => !lesend.includes(name)),
        scope,
      ).toEqual(expect.arrayContaining(erwartet));
      expect(alle).toHaveLength(lesend.length + erwartet.length);
    }
    const nurApi = await t.token(["kontakte:schreiben", "haben:lesen"]);
    expect(await ruf(nurApi, "kontakt_anlegen", { kennung: "x", name: "Fremd" })).toHaveProperty("fehler");
    expect(await t.sql`select 1 from contacts`).toHaveLength(0);
  }, 60_000);

  it("legt Kontakte einmal je Kennung an, warnt bei gleichem Namen und ändert nur Harmloses", async () => {
    const token = await t.token(["haben:kontakte"]);
    const erster = await ruf(token, "kontakt_anlegen", { kennung: "nordwerk 1", name: "Nordwerk GmbH", email: "rechnung@example.test", ort: "Hamburg" });
    expect(erster).toMatchObject({ neuAngelegt: true, kunde: true, lieferant: false, anschrift: { ort: "Hamburg", land: "DE", plz: null } });
    // Was der Assistent zurückbekommt, geht an den Anbieter des Modells
    expect(JSON.stringify(erster)).not.toContain("rechnung@example.test");
    expect(await ruf(token, "kontakt_anlegen", { kennung: "nordwerk 1", name: "Nordwerk GmbH" })).toMatchObject({ neuAngelegt: false, id: erster.id });
    expect((await ruf(token, "kontakt_anlegen", { kennung: "2", name: " nordwerk gmbh " })).fehler).toContain(erster.id);
    expect(await ruf(token, "kontakt_anlegen", { kennung: "2", name: "Nordwerk GmbH", auchBeiGleichemNamen: true })).toMatchObject({ neuAngelegt: true });
    expect(await ruf(token, "kontakt_aendern", { id: erster.id, rolle: "beides", telefon: "040 1234" })).toMatchObject({
      geaendert: ["rolle", "telefon"],
      vorgeschlagen: [],
      kunde: true,
      lieferant: true,
      anschrift: { ort: "Hamburg" },
    });
    expect(await t.sql`select email from contacts where id = ${erster.id}`).toEqual([{ email: "rechnung@example.test" }]);
    for (const feld of ["iban", "bankverbindungen", "taxTreatment", "steuernummer", "paymentTermDays", "archived"])
      expect((await ruf(token, "kontakt_aendern", { id: erster.id, [feld]: "x" })).fehler, feld).toContain(feld);
    expect((await ruf(token, "kontakt_aendern", { id: erster.id, email: "kein-mail" })).fehler).toContain("email");
    expect(await akteure("contacts")).toEqual([expect.stringMatching(/^api:.+:Testzugang$/)]);
  }, 60_000);

  it("schlägt eine andere E-Mail oder Anschrift nur vor; sie gilt erst, wenn jemand sie in der App übernimmt", async () => {
    const token = await t.token(["haben:kontakte"]);
    const { id } = await kunde(token, { email: "rechnung@example.test" });
    const stand = () => t.sql`select name, email, strasse, ort from contacts where id = ${id}`;
    const vorher = { name: "Nordwerk AG", email: "rechnung@example.test", strasse: "Hafenweg 3", ort: "Hamburg" };
    const antwort = await ruf(token, "kontakt_aendern", { id, name: "Nordwerk AG", email: "neu@example.test", ort: "Kiel" });
    expect(antwort).toMatchObject({ geaendert: ["name"], vorgeschlagen: ["email", "ort"], hinweis: expect.stringContaining("übernimmt") });
    expect(await stand()).toEqual([vorher]);
    expect((await ruf(token, "kontakt_aendern", { id, email: "kein-mail" })).fehler).toContain("email");
    // Ein zweiter Vorschlag ergänzt den ersten; was schon so am Kontakt steht, ist keiner
    expect(await ruf(token, "kontakt_aendern", { id, strasse: "Kai 1", ort: "Lübeck", plz: "20457" })).toMatchObject({ vorgeschlagen: ["strasse", "ort"] });
    const [vorschlag, ...weitere] = await api.kontaktVorschlaege(id);
    expect(weitere).toEqual([]);
    expect(vorschlag).toMatchObject({ contactId: id, kontakt: "Nordwerk AG", assistent: "Testzugang" });
    expect(vorschlag!.aenderungen.map(({ name, bisher, neu }) => [name, bisher, neu])).toEqual([
      ["E-Mail", "rechnung@example.test", "neu@example.test"],
      ["Straße", "Hafenweg 3", "Kai 1"],
      ["Ort", "Hamburg", "Lübeck"],
    ]);
    // Übernommen wird, was der Nutzer sah: Ändert der Assistent den Vorschlag dazwischen, gilt der Klick nicht
    const gesehen = { ...vorschlag!, geaendertAm: new Date(Date.parse(vorschlag!.geaendertAm) - 1).toISOString() };
    await expect(api.kontaktVorschlagEntscheiden(AKTEUR, { ...gesehen, uebernehmen: true })).rejects.toThrow("nicht mehr");
    expect(await stand()).toEqual([vorher]);
    await api.kontaktVorschlagEntscheiden(AKTEUR, { ...vorschlag!, uebernehmen: true });
    expect(await stand()).toEqual([{ name: "Nordwerk AG", email: "neu@example.test", strasse: "Kai 1", ort: "Lübeck" }]);
    expect(await akteure("contacts")).toContain(AKTEUR);
    expect(await api.kontaktVorschlaege()).toEqual([]);
    await expect(api.kontaktVorschlagEntscheiden(AKTEUR, { ...vorschlag!, uebernehmen: false })).rejects.toThrow("nicht mehr");

    await ruf(token, "kontakt_aendern", { id, email: "fremd@example.test" });
    await api.kontaktVorschlagEntscheiden(AKTEUR, { ...(await api.kontaktVorschlaege())[0]!, uebernehmen: false });
    expect((await stand())[0]).toMatchObject({ email: "neu@example.test" });
    expect(await api.kontaktVorschlaege(id)).toEqual([]);
  }, 60_000);

  it("legt Artikel an und ändert sie über ihre Nummer", async () => {
    const token = await t.token(["haben:artikel"]);
    const eingabe = { kennung: "a", artikelnummer: "W-1", bezeichnung: "Wartung", einheit: "Std.", einzelpreis: 95.5 };
    expect(await ruf(token, "artikel_anlegen", eingabe)).toMatchObject({ neuAngelegt: true, einzelpreis: 95.5, preise: "netto", steuersatz: 19 });
    expect(await ruf(token, "artikel_anlegen", eingabe)).toMatchObject({ neuAngelegt: false });
    expect((await ruf(token, "artikel_anlegen", { ...eingabe, kennung: "b" })).fehler).toContain("W-1");
    expect(await ruf(token, "artikel_aendern", { artikelnummer: "W-1", einzelpreis: 0.0123 })).toMatchObject({ einzelpreis: 0.0123, bezeichnung: "Wartung" });
    expect((await ruf(token, "artikel_aendern", { artikelnummer: "W-9", einzelpreis: 1 })).fehler).toContain("W-9");
    expect((await ruf(token, "artikel_aendern", { artikelnummer: "W-1", einheit: "Fass" })).fehler).toContain("Fass");
    await t.sql`update company set kleinunternehmer = true`;
    expect(await ruf(token, "artikel_anlegen", { ...eingabe, kennung: "c", artikelnummer: "W-2" })).toMatchObject({ steuersatz: 0 });
  }, 60_000);

  it("bereitet eine Auftragsbestätigung vor; erst das Festschreiben in der App macht sie daraus", async () => {
    const token = await t.token(["haben:kontakte", "haben:auftraege"]);
    const { id: kundeId } = await kunde(token);
    const auftrag = {
      kennung: "auftrag-1",
      kundeId,
      bestellnummer: "B-77",
      positionen: [{ bezeichnung: "Montage", menge: 2, einheit: "Std.", einzelpreis: 80 }],
    };
    const erster = await ruf(token, "auftragsbestaetigung_vorbereiten", auftrag);
    const id = new URL(erster.link).searchParams.get("vorschlag")!;
    expect(erster).toMatchObject({ neuAngelegt: true, kunde: "Nordwerk GmbH", positionen: 1 });
    expect(await t.sql`select 1 from order_confirmations`).toHaveLength(0);
    // Dieselbe Kennung ersetzt den Vorschlag, statt einen zweiten anzulegen
    const zweiter = { ...auftrag, positionen: [{ ...auftrag.positionen[0]!, menge: 3 }] };
    expect(await ruf(token, "auftragsbestaetigung_vorbereiten", zweiter)).toMatchObject({ neuAngelegt: false, link: erster.link });
    expect(await api.auftragEntwuerfe()).toEqual([expect.objectContaining({ id, kunde: "Nordwerk GmbH", brutto: 28_560, assistent: "Testzugang" })]);
    const entwurf = (await api.auftragEntwurf(id))!;
    expect(entwurf.eingabe).toMatchObject({ contactId: kundeId, buyerOrderReference: "B-77", lines: [{ quantity: 3000, unitPrice: 8000, taxRate: 1900 }] });

    await rechnungen.createOrderConfirmation(AKTEUR, entwurf.eingabe, "2026-12-01", { id });
    expect(await api.auftragEntwuerfe()).toEqual([]);
    expect(await api.auftragEntwurf(id)).toBeNull();
    expect((await ruf(token, "auftragsbestaetigung_vorbereiten", auftrag)).fehler).toContain("schon festgeschrieben");
    expect(await ruf(token, "auftragsbestaetigungen", { suche: "nordwerk" })).toMatchObject({ total: 1, auftragsbestaetigungen: [{ id, brutto: 285.6 }] });
    expect(await ruf(token, "auftragsbestaetigungen", { id })).toMatchObject({ positionen: [{ position: 1, bestellt: 3, geliefert: 0, offen: 3 }] });

    for (const [falsch, meldung] of [
      [{ positionen: [{ ...auftrag.positionen[0]!, einheit: "Fass" }] }, "Fass"],
      [{ kundeId: crypto.randomUUID() }, "Kunde nicht gefunden"],
      [{ rabatt: 5 }, "rabatt"],
    ] as const)
      expect((await ruf(token, "auftragsbestaetigung_vorbereiten", { ...auftrag, kennung: "neu", ...falsch })).fehler).toContain(meldung);
    await ruf(token, "auftragsbestaetigung_vorbereiten", { ...auftrag, kennung: "neu" });
    await api.auftragVerwerfen(AKTEUR, (await api.auftragEntwuerfe())[0]!.id);
    expect(await api.auftragEntwuerfe()).toEqual([]);
  }, 60_000);

  it("legt Lieferscheine als Entwurf an und ändert nur die eigenen", async () => {
    const token = await t.token(["haben:kontakte", "haben:auftraege"]);
    const { id: kundeId } = await kunde(token);
    const position = { bezeichnung: "Leihgerät", menge: 1, einheit: "Stk." };
    const frei = await ruf(token, "lieferschein_entwurf_anlegen", { kennung: "l1", kundeId, positionen: [position] });
    expect(frei).toMatchObject({ neuAngelegt: true, status: "entwurf", kunde: "Nordwerk GmbH", positionen: [{ bezeichnung: "Leihgerät", menge: "1 Stk." }] });
    expect(frei.linkZumFestschreiben).toBe(`${frei.link}#festschreiben`);
    expect(await ruf(token, "lieferschein_entwurf_anlegen", { kennung: "l1", kundeId, positionen: [position] })).toMatchObject({
      neuAngelegt: false,
      id: frei.id,
    });
    expect(await ruf(token, "lieferschein_entwurf_aendern", { id: frei.id, kopftext: "Zur Ansicht", fusstext: "Rückgabe bis Januar" })).toMatchObject({
      id: frei.id,
      positionen: [{ menge: "1 Stk." }],
    });
    expect((await t.sql`select intro, note from delivery_note_drafts where id = ${frei.id}`)[0]).toEqual({ intro: "Zur Ansicht", note: "Rückgabe bis Januar" });

    const eingabe = rechnungen.orderConfirmationInputSchema.parse({
      contactId: kundeId,
      lines: [{ description: "Montage", quantity: 5000, unit: "Std.", unitPrice: 8000, taxRate: 1900 }],
    });
    const { confirmation } = await rechnungen.createOrderConfirmation(AKTEUR, eingabe, "2026-12-01", { id: crypto.randomUUID() });
    const zurBestaetigung = { kennung: "l2", auftragsbestaetigungId: confirmation.id, positionen: [{ position: 1, menge: 7 }] };
    const zuViel = await ruf(token, "lieferschein_entwurf_anlegen", zurBestaetigung);
    expect(zuViel.hinweise[0]).toContain("mehr als offen");
    expect((await ruf(token, "lieferschein_entwurf_anlegen", { ...zurBestaetigung, kennung: "l3", kundeId })).fehler).toContain("genau eines");

    const eigener = await rechnungen.createFreeDeliveryNoteDraft(AKTEUR, "2026-12-01");
    expect((await ruf(token, "lieferschein_entwurf_aendern", { id: eigener.id, fusstext: "x" })).fehler).toContain("nicht dieser Zugang");
    const anderer = await t.token(["haben:auftraege"]);
    expect((await ruf(anderer, "lieferschein_entwurf_aendern", { id: frei.id, fusstext: "x" })).fehler).toContain("nicht dieser Zugang");
  }, 60_000);

  it("fragt das Festschreiben nur an, festgeschrieben ist danach nichts", async () => {
    const token = await t.token(["haben:kontakte", "haben:entwuerfe"]);
    const { id: kundeId } = await kunde(token);
    const position = { bezeichnung: "Wartung", menge: 1, einheit: "Std.", einzelpreis: 95 };
    const leer = await ruf(token, "rechnung_entwurf_anlegen", { kennung: "r1", positionen: [position] });
    expect(leer.vorschauPdf).toBe(`http://localhost:3000/api/entwurf/rechnung/${leer.id}`);
    const offen = await ruf(token, "festschreiben_anfragen", { art: "rechnung", id: leer.id });
    expect(offen.offenePunkte.length).toBeGreaterThan(0);
    expect(offen.link).not.toContain("#");
    const felder = { kundeId, leistungVon: "2026-12-01", datum: "2026-12-02" };
    const fertig = await ruf(token, "rechnung_entwurf_anlegen", { kennung: "r2", positionen: [position], ...felder });
    expect(await ruf(token, "festschreiben_anfragen", { art: "rechnung", id: fertig.id })).toEqual({
      status: "entwurf",
      offenePunkte: [],
      link: `http://localhost:3000/rechnungen/${fertig.id}#festschreiben`,
    });
    expect(await t.sql`select distinct status from invoices`).toEqual([{ status: "draft" }]);
    expect((await ruf(token, "festschreiben_anfragen", { art: "angebot", id: fertig.id })).fehler).toContain("gibt es nicht");
  }, 60_000);

  describe("Belege", () => {
    const beleg = async (name: string) => {
      const { uploadDocument } = await import("../../belege/index.ts");
      return (await uploadDocument(AKTEUR, { bytes: pdf(name), filename: `${name}.pdf` })).id;
    };

    it("ergänzt ungebuchte Belege und hält die Steuer laut Beleg, wenn nur die Kategorie wechselt", async () => {
      const token = await t.token(["haben:belege"]);
      const id = await beleg("Hosting");
      expect((await ruf(token, "beleg_ergaenzen", { id, kategorie: "software" })).fehler).toContain("keine Positionen");
      const angaben = { lieferant: "Hostwerk GmbH", belegnummer: "H-1", belegdatum: "2026-11-03", notiz: "Server für den Shop" };
      const positionen = [{ kategorie: null, bezeichnung: "Server", steuersatz: 19, netto: 100.01 }];
      expect(await ruf(token, "beleg_ergaenzen", { id, ...angaben, positionen })).toMatchObject({
        lieferant: "Hostwerk GmbH",
        positionen: [{ kategorie: null, bezeichnung: "Server", steuersatz: 19, netto: 100.01 }],
      });
      // Auf dem Beleg steht ein Cent mehr Steuer, als sich aus dem Netto ergibt
      await t.sql`update document_amounts set tax = 1901 where document_id = ${id}`;
      await ruf(token, "beleg_ergaenzen", { id, kategorie: "software" });
      expect(await t.sql`select net::int, tax::int from document_amounts where document_id = ${id}`).toEqual([{ net: 10_001, tax: 1901 }]);
      expect((await ruf(token, "beleg", { id })).kategorie).toBeTruthy();
      expect(await t.sql`select note, locked_at from documents where id = ${id}`).toEqual([{ note: angaben.notiz, locked_at: null }]);
      expect((await ruf(token, "beleg_ergaenzen", { id, kategorie: "software", positionen })).fehler).toContain("entweder");
      expect((await ruf(token, "beleg_ergaenzen", { id, reverseCharge: "eu" })).fehler).toContain("reverseCharge");
      expect((await ruf(token, "beleg_ergaenzen", { id: crypto.randomUUID(), notiz: "x" })).fehler).toContain("nicht gefunden");
      expect(await t.sql`select 1 from journal_entries`).toHaveLength(0);
    }, 60_000);

    const senden = (link: string, datei?: Uint8Array, name = "beleg.pdf") => {
      const headers = { "x-upload-token": link };
      if (!datei) return api.uploadStandAnfrage(new Request("http://localhost:3000/api/beleg-upload", { headers }));
      const body = new FormData();
      body.append("datei", new File([datei as BlobPart], name));
      return api.uploadAnfrage(new Request("http://localhost:3000/api/beleg-upload", { method: "POST", headers, body }));
    };

    it("nimmt über den Link nur so viele Belege an wie erlaubt und zeigt dem Assistenten, was ankam", async () => {
      const token = await t.token(["haben:belege"]);
      const link = await ruf(token, "beleg_upload_link", { kennung: "quittungen", dateien: 2 });
      const geheim = new URL(link.link).hash.slice(1);
      expect(new URL(link.link).search).toBe("");
      expect(await (await senden(geheim)).json()).toEqual({ frei: 2, bis: link.gueltigBis });
      expect((await senden(geheim, new TextEncoder().encode("kein Beleg"), "x.txt")).status).toBe(422);
      const antworten = await Promise.all(["eins", "zwei", "drei"].map((name) => senden(geheim, pdf(name), `${name}.pdf`)));
      expect(antworten.map((a) => a.status).sort()).toEqual([201, 201, 422]);
      await warten();
      const danach = await ruf(token, "beleg_upload_link", { kennung: "quittungen" });
      expect(danach).toMatchObject({ neuAngelegt: false, link: link.link, nochFrei: 0 });
      expect(danach.belege).toHaveLength(2);
      expect(await t.sql`select distinct status, locked_at from documents`).toEqual([{ status: "neu", locked_at: null }]);
      // Das Token steht weder in der Tabelle noch im Änderungsprotokoll
      expect(JSON.stringify(await t.sql`select * from openbuch_upload_links`)).not.toContain(geheim);
      expect(await t.sql`select 1 from audit_log a where a::text like ${`%${geheim}%`}`).toHaveLength(0);
    }, 60_000);

    it("antwortet ohne gültigen Link immer gleich: erfunden, verändert, abgelaufen, Token widerrufen oder ohne Recht", async () => {
      const token = await t.token(["haben:belege"]);
      const { link } = await ruf(token, "beleg_upload_link", { kennung: "k" });
      const geheim = new URL(link).hash.slice(1);
      const id = hochladen.linkId(geheim)!;
      expect(hochladen.uploadToken(id)).toBe(geheim);
      const ablehnung = async (wert: string) => {
        const [stand, upload] = [await senden(wert), await senden(wert, pdf("x"))];
        expect([stand.status, upload.status]).toEqual([404, 404]);
        return JSON.stringify([await stand.json(), await upload.json()]);
      };
      const erfunden = await ablehnung("A".repeat(64));
      expect(await ablehnung("")).toBe(erfunden);
      expect(await ablehnung(hochladen.uploadToken(crypto.randomUUID()))).toBe(erfunden);
      expect(await ablehnung(`${geheim.slice(0, -1)}${geheim.endsWith("A") ? "B" : "A"}`)).toBe(erfunden);
      for (const [kaputt, heil] of [
        ["update openbuch_upload_links set expires_at = now()", "update openbuch_upload_links set expires_at = now() + interval '9 minutes'"],
        ["update mcp_tokens set revoked_at = now()", "update mcp_tokens set revoked_at = null"],
        ["update mcp_tokens set scopes = '{haben:lesen}'", "update mcp_tokens set scopes = '{haben:belege}'"],
        ["update company set mcp_enabled = false", "update company set mcp_enabled = true"],
        ["update mcp_tokens set responsible_id = null", `update mcp_tokens set responsible_id = '${AKTEUR}'`],
      ] as const) {
        await t.sql.unsafe(kaputt);
        expect(await ablehnung(geheim), kaputt).toBe(erfunden);
        await t.sql.unsafe(heil);
      }
      expect((await senden(geheim)).status).toBe(200);
      expect(await t.sql`select 1 from documents`).toHaveLength(0);
      expect(mcp.rateLimited("anderer")).toBe(false);
    }, 60_000);
  });
});
