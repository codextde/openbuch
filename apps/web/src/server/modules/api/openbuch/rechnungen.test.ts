import { addDays } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/** Verkaufsbelege über die REST-API: Angebot festschreiben und annehmen, Lieferschein und Rechnung daraus, Storno, Korrektur, XML */
describe.skipIf(!testDatabaseUrl)("REST-API: Verkaufsbelege (Postgres)", () => {
  let t: TestApi;
  let kunde: string;

  beforeAll(async () => {
    t = await testApi();
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
    const anlegen = await t.call(await t.token(["kontakte:schreiben"]), "POST", "/kontakte", {
      name: "Kundin Alpha",
      strasse: "Lindenweg 3",
      plz: "10115",
      ort: "Berlin",
      email: "alpha@example.test",
    });
    kunde = anlegen.json.id;
  }, 120_000);

  const zeile = (extra: Record<string, unknown> = {}) => ({
    description: "Keramikbecher",
    quantity: 2_000,
    unit: "Stk.",
    unitPrice: 2_400,
    taxRate: 1900,
    ...extra,
  });
  const entwurf = async (token: string, extra: Record<string, unknown> = {}) => {
    const response = await t.call(token, "POST", "/rechnungen", {
      contactId: kunde,
      issueDate: "2026-11-02",
      serviceFrom: "2026-11-02",
      lines: [zeile(), zeile({ description: "Versand", quantity: 1_000, unitPrice: 500 })],
      ...extra,
    });
    expect(response.json, JSON.stringify(response.json)).toMatchObject({ status: "draft" });
    return response.json as { id: string };
  };
  const festgeschrieben = async (token: string, extra: Record<string, unknown> = {}) => {
    const { id } = await entwurf(token, extra);
    const response = await t.call(token, "POST", `/rechnungen/${id}/festschreiben`, {});
    expect(response.status, JSON.stringify(response.json)).toBe(200);
    return response.json as { id: string; number: string };
  };
  const shop = { externalSource: "shop", externalId: "b-1" };

  it("schreibt ein Angebot fest, nimmt die Antwort mit Auswahl an und macht einen Lieferschein und eine Rechnung daraus", async () => {
    const token = await t.token(
      ["angebote:entwuerfe", "angebote:festschreiben", "lieferscheine:entwuerfe", "lieferscheine:festschreiben", "rechnungen:entwuerfe"],
      "*",
    );
    const angebot = await t.call(token, "POST", "/angebote", {
      contactId: kunde,
      discount: { kind: "prozent", value: 1_000 },
      lines: [zeile({ discount: { kind: "betrag", value: 100 } }), zeile({ description: "Untersetzer", kind: "optional" })],
    });
    expect(angebot.status, JSON.stringify(angebot.json)).toBe(201);
    expect(angebot.json).toMatchObject({
      discount: { kind: "prozent", value: 1_000 },
      lines: [{ discount: { kind: "betrag", value: 100 } }, { discount: null }],
    });
    const { id } = angebot.json;
    expect((await t.call(await t.token(["angebote:entwuerfe"]), "POST", `/angebote/${id}/festschreiben`, {})).status).toBe(403);
    expect((await t.call(token, "POST", `/angebote/${id}/antwort`, { decision: "angenommen" })).status).toBe(422);
    const fest = await t.call(token, "POST", `/angebote/${id}/festschreiben`, {});
    expect(fest.json).toMatchObject({ status: "final", listStatus: "offen" });
    expect((await t.call(token, "POST", `/angebote/${id}/festschreiben`, {})).json.number).toBe(fest.json.number);
    expect((await t.call(token, "POST", `/angebote/${id}/antwort`, { decision: "abgelehnt", choices: [2] })).status).toBe(400);
    const angenommen = await t.call(token, "POST", `/angebote/${id}/antwort`, { decision: "angenommen", choices: [2] });
    expect(angenommen.json).toMatchObject({ decision: "angenommen", choices: [2] });

    const lieferschein = await t.call(token, "POST", `/angebote/${id}/lieferschein`, { externalSource: "wawi", externalId: "p-1", intro: "Ihr Abruf 7" });
    expect(lieferschein.status, JSON.stringify(lieferschein.json)).toBe(201);
    expect(lieferschein.json).toMatchObject({
      status: "draft",
      contactId: kunde,
      intro: "Ihr Abruf 7",
      lines: [{ description: "Keramikbecher" }, { description: "Untersetzer" }],
    });
    expect((await t.call(token, "POST", `/angebote/${id}/lieferschein`, { externalSource: "wawi", externalId: "p-1" })).json.id).toBe(lieferschein.json.id);
    expect((await t.call(token, "POST", "/rechnungen/aus-lieferscheinen", { deliveryNoteIds: [lieferschein.json.id] })).status).toBe(422);
    expect((await t.call(token, "POST", `/lieferscheine/${lieferschein.json.id}/festschreiben`, {})).json).toMatchObject({ festgeschrieben: true });
  });

  it("Lieferschein aus einem Angebot, dessen Markenprofil gelöscht ist: wie in der App mit dem Standardprofil", async () => {
    const stamm = await import("../../stammdaten/index.ts");
    const leer = { brand: "", email: "", phone: "", website: "", bankverbindungId: null, defaultKost1Id: null, defaultKost2Id: null };
    const marke = await stamm.markenprofilAnlegen(AKTEUR, { ...leer, name: "Marke B" });
    const token = await t.token(["angebote:entwuerfe", "angebote:festschreiben", "lieferscheine:entwuerfe"], "*");
    const angenommen = async () => {
      const angebot = await t.call(token, "POST", "/angebote", { contactId: kunde, letterheadProfileId: marke, lines: [zeile()] });
      expect(angebot.status, JSON.stringify(angebot.json)).toBe(201);
      await t.call(token, "POST", `/angebote/${angebot.json.id}/festschreiben`, {});
      expect((await t.call(token, "POST", `/angebote/${angebot.json.id}/antwort`, { decision: "angenommen" })).json).toMatchObject({ decision: "angenommen" });
      return angebot.json.id as string;
    };
    const lieferschein = async (id: string) => {
      const { status, json } = await t.call(token, "POST", `/angebote/${id}/lieferschein`, {});
      expect(status, JSON.stringify(json)).toBe(201);
      const [row] = await t.sql`select letterhead_profile_id from delivery_note_drafts where id = ${json.id}`;
      return row?.letterhead_profile_id ?? null;
    };
    const [mitMarke, ohne] = [await angenommen(), await angenommen()];
    expect(await lieferschein(mitMarke)).toBe(marke);
    await stamm.markenprofilLoeschen(AKTEUR, marke);
    expect(await lieferschein(ohne)).toBeNull();
  });

  it("berechnet festgeschriebene Lieferscheine einer Auftragsbestätigung und jeden nur einmal", async () => {
    const token = await t.token(["auftragsbestaetigungen:anlegen", "lieferscheine:entwuerfe", "lieferscheine:festschreiben", "rechnungen:entwuerfe"], "*");
    const bestaetigung = await t.call(token, "POST", "/auftragsbestaetigungen", { contactId: kunde, lines: [zeile()], ...shop });
    expect(bestaetigung.status, JSON.stringify(bestaetigung.json)).toBe(201);
    const lieferschein = await t.call(token, "POST", "/lieferscheine", { orderConfirmationId: bestaetigung.json.id });
    await t.call(token, "POST", `/lieferscheine/${lieferschein.json.id}/festschreiben`, {});
    const rechnung = await t.call(token, "POST", "/rechnungen/aus-lieferscheinen", { deliveryNoteIds: [lieferschein.json.id] });
    expect(rechnung.status, JSON.stringify(rechnung.json)).toBe(201);
    expect(rechnung.json).toMatchObject({ status: "draft", contactId: kunde, net: 4_800 });
    expect((await t.call(token, "POST", "/rechnungen/aus-lieferscheinen", { deliveryNoteIds: [lieferschein.json.id] })).status).toBe(422);

    // Nur die App schreibt das Datum bis zum Festschreiben fort
    const { finalizeInvoice } = await import("../../rechnungen/index.ts");
    vi.setSystemTime(new Date(`${addDays(rechnung.json.issueDate, 12)}T10:00:00Z`));
    try {
      const fest = await finalizeInvoice(AKTEUR, rechnung.json.id, kleinunternehmerStand);
      expect(fest).toMatchObject({ status: "final", issueDate: rechnung.json.issueDate });
    } finally {
      vi.useRealTimers();
    }
  });

  it("nimmt Rabatt je Position, Ansprechpartner und unbekannte Einheiten nur auf Verlangen und mit Recht", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "kontakte:schreiben", "stammdaten:schreiben"]);
    const person = await t.call(token, "POST", `/kontakte/${kunde}/ansprechpartner`, { name: "Eva Beispiel" });
    const lines = [zeile({ unit: "Palette", discount: { kind: "prozent", value: 5_000 } })];
    const artikel = { number: "P-1", description: "Palettenplatz", unit: "Palette", unitPrice: 900, taxRate: 1900 };
    expect((await t.call(await t.token(["artikel:schreiben"]), "POST", "/artikel", artikel)).status).toBe(422);
    const ohneRecht = await t.call(await t.token(["rechnungen:entwuerfe"]), "POST", "/rechnungen", { contactId: kunde, lines, createUnits: true });
    expect(ohneRecht.status).toBe(403);
    const rechnung = await t.call(token, "POST", "/rechnungen", { contactId: kunde, contactPersonId: person.json.id, lines, createUnits: true });
    expect(rechnung.json, JSON.stringify(rechnung.json)).toMatchObject({
      net: 2_400,
      contactPersonId: person.json.id,
      lines: [{ unit: "Palette", discount: { kind: "prozent", value: 5_000 } }],
    });
    expect((await t.call(token, "GET", "/einheiten")).json.data).toContainEqual({ label: "Palette", code: "C62", custom: true, archived: false });
    const geaendert = await t.call(token, "PATCH", `/rechnungen/${rechnung.json.id}`, { note: "Danke" });
    expect(geaendert.json).toMatchObject({ net: 2_400, contactPersonId: person.json.id });
  });

  it("liefert das XML nur festgeschrieben und storniert idempotent, nur mit Recht und nur für die Quelle", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    const offen = await entwurf(token);
    expect((await t.call(token, "GET", `/rechnungen/${offen.id}/xml`)).status).toBe(409);
    expect((await t.call(token, "POST", `/rechnungen/${offen.id}/storno`, {})).status).toBe(409);
    const rechnung = await festgeschrieben(token, shop);
    const xml = await t.call(token, "GET", `/rechnungen/${rechnung.id}/xml`);
    expect(xml.headers.get("content-type")).toBe("application/xml");
    expect(xml.json).toContain(rechnung.number);

    expect((await t.call(await t.token(["rechnungen:festschreiben"], "shop"), "POST", `/rechnungen/${rechnung.id}/storno`, {})).status).toBe(403);
    await entwurf(token, { externalSource: "anderer", externalId: "1" });
    expect((await t.call(await t.token(["rechnungen:stornieren"], "anderer"), "POST", `/rechnungen/${rechnung.id}/storno`, {})).status).toBe(403);
    const nurShop = await t.token(["rechnungen:stornieren"], "shop");
    const storno = await t.call(nurShop, "POST", `/rechnungen/${rechnung.id}/storno`, {});
    expect(storno.status, JSON.stringify(storno.json)).toBe(201);
    expect(storno.json).toMatchObject({ kind: "storno", status: "final", correctsId: rechnung.id });
    const wieder = await t.call(nurShop, "POST", `/rechnungen/${rechnung.id}/storno`, {});
    expect([wieder.status, wieder.json.id]).toEqual([200, storno.json.id]);
    expect((await t.call(nurShop, "GET", `/rechnungen/${rechnung.id}`)).json.listStatus).toBe("storniert");
    const [salden] = await t.sql`select sum(debit - credit)::int as saldo from journal_lines`;
    expect(salden!.saldo).toBe(0);
  });

  it("korrigiert einzelne Positionen, schreibt auf Wunsch gleich fest und bucht mit Idempotency-Key nur einmal", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    const rechnung = await festgeschrieben(token);
    const pfad = `/rechnungen/${rechnung.id}/korrektur`;
    expect((await t.call(token, "POST", pfad, { positions: [7] })).json.error.issues[0].path).toBe("positions");
    const alsEntwurf = await t.call(token, "POST", pfad, { positions: [2] });
    expect(alsEntwurf.json).toMatchObject({ kind: "korrektur", status: "draft", net: -500 });
    await t.call(token, "DELETE", `/rechnungen/${alsEntwurf.json.id}`);

    const kopf = { "Idempotency-Key": "korrektur-1" };
    const fest = await t.call(token, "POST", pfad, { positions: [2], festschreiben: true }, kopf);
    expect(fest.status, JSON.stringify(fest.json)).toBe(201);
    expect(fest.json).toMatchObject({ kind: "korrektur", status: "final", net: -500 });
    const wieder = await t.call(token, "POST", pfad, { positions: [2], festschreiben: true }, kopf);
    expect([wieder.status, wieder.json.id, wieder.headers.get("idempotency-replayed")]).toEqual([201, fest.json.id, "true"]);
    expect((await t.call(token, "POST", pfad, { positions: [1], festschreiben: true }, kopf)).status).toBe(422);
    expect((await t.sql`select count(*)::int as n from invoices where kind = 'korrektur'`)[0]!.n).toBe(1);
    // Ganz zurückgenommen läge die Summe über der Rechnung: nichts bleibt stehen, auch kein Entwurf
    expect((await t.call(token, "POST", pfad, { festschreiben: true })).status).toBe(422);
    expect((await t.sql`select count(*)::int as n from invoices where kind = 'korrektur'`)[0]!.n).toBe(1);
  });

  it("nimmt eine Position nicht zweimal zurück und mindert die Umsatzsteuer keines Satzes unter 0, auch nicht aus der App", async () => {
    const rechnungen = await import("../../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../../auswertungen/index.ts");
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    const lines = [zeile(), zeile({ description: "Kochbuch", quantity: 1_000, unitPrice: 2_000, taxRate: 700 })];
    const { id } = await festgeschrieben(token, { lines });
    const pfad = `/rechnungen/${id}/korrektur`;
    expect((await t.call(token, "POST", pfad, { positions: [2], festschreiben: true })).status).toBe(201);
    const zweimal = await t.call(token, "POST", pfad, { positions: [2], festschreiben: true });
    expect([zweimal.status, zweimal.json.error.message]).toEqual([422, expect.stringContaining("7 %")]);
    const korrekturen = () => t.sql`select status from invoices where kind = 'korrektur'`;
    expect(await korrekturen()).toEqual([{ status: "final" }]);

    // Beide Positionen mit demselben Satz: Den Satz deckt die andere, die Position selbst ist trotzdem schon weg
    const gleich = await festgeschrieben(token);
    expect((await t.call(token, "POST", `/rechnungen/${gleich.id}/korrektur`, { positions: [2], festschreiben: true })).status).toBe(201);
    const nochmal = await t.call(token, "POST", `/rechnungen/${gleich.id}/korrektur`, { positions: [2], festschreiben: true });
    expect([nochmal.status, nochmal.json.error.message]).toEqual([422, expect.stringContaining("Versand")]);
    // In der App: der Entwurf entsteht, festschreiben lässt er sich nicht, auch nicht unter anderem Namen
    const zeilen = await t.sql`select id from invoice_lines where invoice_id = ${id} and position = 2`;
    const entwurfApp = await rechnungen.createCorrection(AKTEUR, id, "2026-11-20", { kind: "positionen", lineIds: [zeilen[0]!.id] });
    await t.sql`update invoice_lines set description = 'Nachlass Bücher' where invoice_id = ${entwurfApp.id}`;
    await expect(rechnungen.finalizeInvoice(AKTEUR, entwurfApp.id, kleinunternehmerStand)).rejects.toThrow("7 %");
  }, 60_000);

  it("nimmt einen Teil der Menge zurück, einen festen Rabatt im Verhältnis, und nie mehr als berechnet", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    // Fünf Becher zu 24,00 € mit 10,00 € Rabatt, dazu 5,00 € Versand und 11,50 € Rabatt auf alles: 103,50 € netto
    const lines = [zeile({ quantity: 5_000, discount: { kind: "betrag", value: 1_000 } }), zeile({ description: "Versand", quantity: 1_000, unitPrice: 500 })];
    const rechnung = await festgeschrieben(token, { lines, discount: { kind: "betrag", value: 1_150 } });
    const pfad = `/rechnungen/${rechnung.id}/korrektur`;
    const zuViel = await t.call(token, "POST", pfad, { quantities: [{ position: 1, quantity: 6_000 }] });
    expect([zuViel.status, zuViel.json.error.issues[0].path, zuViel.json.error.message]).toEqual([422, "quantities", expect.stringMatching(/5\sStk\./)]);
    expect((await t.call(token, "POST", pfad, { quantities: [{ position: 9, quantity: 1 }] })).status).toBe(422);
    const doppelt = [1, 1].map((position) => ({ position, quantity: 1_000 }));
    expect((await t.call(token, "POST", pfad, { quantities: doppelt })).status).toBe(422);
    expect((await t.call(token, "POST", pfad, { positions: [2], quantities: [{ position: 1, quantity: 1_000 }] })).status).toBe(400);

    const teil = await t.call(token, "POST", pfad, { quantities: [{ position: 1, quantity: 2_000 }], festschreiben: true });
    expect(teil.status, JSON.stringify(teil.json)).toBe(201);
    // Zwei von fünf: 48,00 € abzüglich 4,00 € Positionsrabatt und 2/5 von 11,00 € Anteil am Gesamtrabatt
    expect(teil.json).toMatchObject({ kind: "korrektur", status: "final", net: -3_960, lines: [{ quantity: 2_000 }] });
    const rest = await t.call(token, "POST", pfad, { quantities: [{ position: 1, quantity: 3_000 }], festschreiben: true });
    expect(rest.json, JSON.stringify(rest.json)).toMatchObject({ net: -5_940 });
    const nochmal = await t.call(token, "POST", pfad, { quantities: [{ position: 1, quantity: 1_000 }], festschreiben: true });
    expect([nochmal.status, (await t.sql`select count(*)::int as n from invoices where kind = 'korrektur'`)[0]!.n]).toEqual([422, 2]);
    const [salden] = await t.sql`select sum(debit - credit)::int as saldo from journal_lines`;
    expect(salden!.saldo).toBe(0);
  }, 60_000);

  it("legt eine freie Korrektur an und schreibt sie nur mit einem Token für alle Rechnungen fest", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    await entwurf(token, shop);
    const quelle = await t.token(["rechnungen:stornieren"], "shop");
    const pfad = "/rechnungen/freie-korrektur";
    const bonus = {
      contactId: kunde,
      issueDate: "2026-11-20",
      lines: [{ description: "Jahresbonus 2026", amount: 10_000, taxRate: 1900 }],
      serviceFrom: "2026-01-01",
      serviceTo: "2026-10-31",
      reason: "Jahresbonus",
    };
    expect((await t.call(await t.token(["rechnungen:entwuerfe"]), "POST", pfad, bonus)).status).toBe(403);
    const entwurfen = await t.call(quelle, "POST", pfad, bonus);
    expect(entwurfen.json, JSON.stringify(entwurfen.json)).toMatchObject({
      kind: "korrektur",
      status: "draft",
      net: -10_000,
      gross: -11_900,
      correctsId: null,
    });
    expect((await t.call(quelle, "POST", pfad, { ...bonus, festschreiben: true })).status).toBe(403);

    // Zuerst: Nach der Korrektur vom 20.11. läge ihr Datum vor dem Beginn der Bücher (#4416)
    const eigene = await festgeschrieben(token);
    const fest = await t.call(token, "POST", pfad, { ...bonus, festschreiben: true }, { "Idempotency-Key": "bonus-2026" });
    expect(fest.json, JSON.stringify(fest.json)).toMatchObject({ status: "final", net: -10_000, reason: "Jahresbonus" });
    expect((await t.call(token, "POST", pfad, { ...bonus, festschreiben: true }, { "Idempotency-Key": "bonus-2026" })).json.id).toBe(fest.json.id);

    // Dieselben Regeln wie im Formular: ohne Zeitraum und Rechnung nichts, eine eigene Rechnung an ihr selbst, nur bekannte Steuerfälle
    const anzahl = async () => (await t.sql`select count(*)::int as n from invoices where kind = 'korrektur'`)[0]!.n;
    const vorher = await anzahl();
    const ohne = await t.call(token, "POST", pfad, { ...bonus, serviceFrom: null, serviceTo: null, festschreiben: true });
    expect([ohne.status, ohne.json.error.message]).toEqual([422, expect.stringContaining("Rechnungen oder den Zeitraum")]);
    const doppelt = await t.call(token, "POST", pfad, { ...bonus, concerns: [{ number: eigene.number, issueDate: "2026-11-02" }] });
    expect([doppelt.status, doppelt.json.error.message]).toEqual([422, expect.stringContaining(eigene.number)]);
    expect((await t.call(token, "POST", pfad, { ...bonus, taxTreatment: "differenz" })).status).toBe(400);
    expect((await t.call(token, "POST", pfad, { ...bonus, lines: [{ ...bonus.lines[0], amount: -5 }] })).status).toBe(400);
    expect(await anzahl()).toBe(vorher);
  }, 60_000);

  it("lehnt einen Rabatt je Position an einer Vorlage ab, statt ihn wegzulassen", async () => {
    const token = await t.token(["rechnungen:vorlagen-anlegen"]);
    const vorlage = { name: "Wartung", contactId: kunde, nextDate: "2027-01-01", recurrence: "P1M" };
    const mitRabatt = await t.call(token, "POST", "/rechnungen/wiederkehrend", { ...vorlage, lines: [zeile({ discount: { kind: "prozent", value: 1_000 } })] });
    expect([mitRabatt.status, JSON.stringify(mitRabatt.json)]).toEqual([400, expect.stringContaining("Rabatt je Position")]);
    const ohne = await t.call(token, "POST", "/rechnungen/wiederkehrend", { ...vorlage, lines: [zeile({ discount: null })] });
    expect(ohne.status, JSON.stringify(ohne.json)).toBe(201);
  });

  it("liest Quellbelege nur mit dem Recht auf sie: Lieferscheine für eine Rechnung, ein Angebot für einen Lieferschein", async () => {
    const alles = await t.token(
      ["angebote:entwuerfe", "angebote:festschreiben", "auftragsbestaetigungen:anlegen", "lieferscheine:entwuerfe", "lieferscheine:festschreiben"],
      "*",
    );
    const auftrag = (await t.call(alles, "POST", "/auftragsbestaetigungen", { contactId: kunde, lines: [zeile()], ...shop })).json;
    const note = (await t.call(alles, "POST", "/lieferscheine", { orderConfirmationId: auftrag.id })).json;
    await t.call(alles, "POST", `/lieferscheine/${note.id}/festschreiben`, {});
    const angebot = (await t.call(alles, "POST", "/angebote", { contactId: kunde, lines: [zeile()] })).json;
    await t.call(alles, "POST", `/angebote/${angebot.id}/festschreiben`, {});
    await t.call(alles, "POST", `/angebote/${angebot.id}/antwort`, { decision: "angenommen" });
    const nurRechnungen = await t.token(["rechnungen:entwuerfe"]);
    const rechnung = await t.call(nurRechnungen, "POST", "/rechnungen/aus-lieferscheinen", { deliveryNoteIds: [note.id] });
    expect([rechnung.status, rechnung.json.error.message]).toEqual([403, expect.stringContaining("lieferscheine:lesen")]);
    const nurLieferscheine = await t.token(["lieferscheine:entwuerfe"]);
    const lieferschein = await t.call(nurLieferscheine, "POST", `/angebote/${angebot.id}/lieferschein`, { externalSource: "wawi", externalId: "p-1" });
    expect([lieferschein.status, lieferschein.json.error.message]).toEqual([403, expect.stringContaining("angebote:lesen")]);
    expect(await t.sql`select 1 from invoices`).toHaveLength(0);
  }, 60_000);

  it("Angebot und Lieferschein eines KI-Assistenten schreibt auch ein Token für alle Belege nicht fest", async () => {
    const { KI_ASSISTENT_QUELLE } = await import("../../rechnungen/index.ts");
    const token = await t.token(["angebote:entwuerfe", "angebote:festschreiben", "lieferscheine:entwuerfe", "lieferscheine:festschreiben"], "*");
    const angebot = (await t.call(token, "POST", "/angebote", { contactId: kunde, lines: [zeile()] })).json.id;
    const note = (await t.call(token, "POST", "/lieferscheine", { contactId: kunde, lines: [{ description: "Becher", quantity: 1_000, unit: "Stk." }] })).json
      .id;
    for (const [pfad, tabelle, id] of [
      ["angebote", "quotes", angebot],
      ["lieferscheine", "delivery_note_drafts", note],
    ]) {
      await t.sql`update ${t.sql(tabelle)} set external_source = ${KI_ASSISTENT_QUELLE}, external_id = 'x:1' where id = ${id}`;
      const antwort = await t.call(token, "POST", `/${pfad}/${id}/festschreiben`, {});
      expect([pfad, antwort.status, antwort.json.error?.message]).toEqual([pfad, 422, expect.stringContaining("KI-Assistenten")]);
    }
    expect((await t.sql`select status from quotes`)[0]!.status).toBe("draft");
  }, 60_000);

  it("Entwürfe eines KI-Assistenten schreibt auch ein Token für alle Belege nicht fest", async () => {
    const { createDraftForReference, KI_ASSISTENT_QUELLE, draftSchema } = await import("../../rechnungen/index.ts");
    const input = draftSchema.parse({
      contactId: kunde,
      issueDate: "2026-11-02",
      serviceFrom: "2026-11-02",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [zeile()],
    });
    const { invoice } = await createDraftForReference(AKTEUR, input, { externalSource: KI_ASSISTENT_QUELLE, externalId: "x:1" });
    const token = await t.token(["rechnungen:festschreiben"], "*", { finalizeUnpaid: true });
    const response = await t.call(token, "POST", `/rechnungen/${invoice.id}/festschreiben`, {});
    expect([response.status, response.json.error.message]).toEqual([422, expect.stringContaining("KI-Assistenten")]);
  });
});
