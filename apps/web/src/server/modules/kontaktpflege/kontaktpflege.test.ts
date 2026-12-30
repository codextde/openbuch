import { addDays } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { betrachter } from "../../rechte/betrachter.ts";
import { today } from "../../today.ts";
import { ACTOR, angebot, grundlage, type PortalModule, portalModule } from "../kundenportal/test-portal.ts";
import { setMailTransportForTests } from "../mail/transport.ts";

/* Zeitleiste, Aufgaben, Kommentare und Tags am Kontakt (Postgres). Alle Daten sind erfunden */

const LENA = "nutzer-lena";
const OLE = "nutzer-ole";
const lena = betrachter({ id: LENA, role: "inhaber" });
const ole = betrachter({ id: OLE, role: "inhaber" });
const ALLES = { gruppe: null, tags: [], nach: null } as const;

describe.skipIf(!testDatabaseUrl)("Kontakte im Alltag (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  let p: typeof import("./index.ts");
  let meldungen: typeof import("../benachrichtigung/index.ts");
  let tags: typeof import("../tags/index.ts");
  // let: beforeEach legt sie je Test neu an
  let kunde: string;

  const aufgabe = (werte: Partial<import("./aufgaben.ts").AufgabeEingabe> = {}) => ({
    titel: "Rückruf wegen Küche",
    text: "",
    faelligAm: null,
    erinnern: null,
    zustaendig: null,
    contactId: null,
    beleg: null,
    tags: [],
    ...werte,
  });
  const verlauf = async (filter: Partial<import("./verlauf.ts").VerlaufFilter> = {}, id = kunde) => p.ladeVerlauf(lena, id, { ...ALLES, ...filter }, today());

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await portalModule();
    p = await import("./index.ts");
    meldungen = await import("../benachrichtigung/index.ts");
    tags = await import("../tags/index.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_tag_links, openbuch_kommentare, openbuch_aufgaben, openbuch_aufgaben_verworfen, tags, contact_files, contact_notes, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_choices, quote_lines, quotes, quote_number_counters, cash_entries, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber')`;
    // Einen zweiten Inhaber gibt es nur mit eingelöster Einladung (0612)
    await sql`insert into invitations (label, role, token_hash, expires_at, created_by, accepted_at, accepted_email)
      values ('Ole', 'inhaber', 'x', now(), ${LENA}, now(), 'ole@example.invalid')`;
    await sql`insert into "user" (id, name, email, role) values (${OLE}, 'Ole Muster', 'ole@example.invalid', 'inhaber')`;
    setMailTransportForTests(() => ({ sendMail: async () => undefined }));
    kunde = (await grundlage(sql, m)).id;
  });

  it("zeigt Belege, Notizen, Dateien, Mails, erledigte Aufgaben und Kommentare in einer Reihenfolge", async () => {
    const q = await angebot(m, kunde);
    const notiz = await m.kontakte.createContactNote(LENA, kunde, "Will im Herbst renovieren");
    await sql`insert into mail_log (kind, recipient, subject, ok, quote_id, contact_id) values ('angebot', 'erika@example.org', 'Ihr Angebot', true, ${q.id}, null)`;
    await sql`insert into contact_files (contact_id, date, label, sha256, size, mime_type, filename, created_by)
      values (${kunde}, ${addDays(today(), -3)}, 'Grundriss', ${"a".repeat(64)}, 2048, 'application/pdf', 'grundriss.pdf', ${OLE})`;
    await sql`insert into documents (sha256, filename, mime_type, size, invoice_number, supplier_contact_id, document_date, gross)
      values (${"b".repeat(64)}, 'beleg.pdf', 'application/pdf', 10, 'LI-7', ${kunde}, ${addDays(today(), -10)}, 11900)`;
    const id = await p.legeAufgabeAn(lena, aufgabe({ contactId: kunde }));
    await p.setzeErledigt(ole, id, true);
    await p.schreibeKommentar(lena, { bezug: { art: "angebot", id: q.id }, text: "Preis noch mal prüfen" });

    const { eintraege, anzahl, weiter } = await verlauf();
    expect(weiter).toBeNull();
    expect(anzahl).toEqual({ belege: 2, mails: 1, notizen: 1, dateien: 1, aufgaben: 1, kommentare: 1 });
    expect(eintraege.slice(-2).map(({ titel, betrag, pfad }) => [titel, betrag, pfad])).toEqual([
      ["Grundriss", null, expect.stringContaining("/api/unterlage/")],
      ["Beleg LI-7", "119,00\u00a0€", expect.stringContaining("/belege/")],
    ]);
    const titel = eintraege.map((e) => e.titel);
    expect(titel).toEqual(
      expect.arrayContaining([
        `Angebot ${q.number}`,
        "Angebot per E-Mail",
        "Notiz",
        "Aufgabe erledigt: Rückruf wegen Küche",
        `Kommentar zu Angebot ${q.number}`,
      ]),
    );
    expect(eintraege.find((e) => e.art === "angebot")).toMatchObject({ status: { art: "angebot", angebot: { listStatus: "offen" } }, kommentare: 1 });
    expect(eintraege.find((e) => e.id === notiz)).toMatchObject({ text: "Will im Herbst renovieren", person: "Lena Beispiel" });
    expect(eintraege.find((e) => e.art === "aufgabe")).toMatchObject({ person: "Ole Muster" });
    expect((await verlauf({ gruppe: "mails" })).eintraege.map((e) => e.detail)).toEqual(["an erika@example.org · Ihr Angebot"]);
  });

  it("zeigt zu jeder E-Mail die gespeicherten Dateien, auch zu Auftragsbestätigung und Entwurf, und mehrere Mahnungen als eine", async () => {
    const q = await angebot(m, kunde);
    const mail = async (kind: string, bezug: { quote?: string; contact?: string; entwurf?: string }, messageId: string, dateien: [string, string][]) => {
      const [{ id }] = (await sql`insert into mail_log (kind, recipient, subject, ok, quote_id, contact_id, message_id, attachments)
        values (${kind}, 'erika@example.org', ${kind}, true, ${bezug.quote ?? null}, ${bezug.contact ?? null}, ${messageId}, ${dateien.map(([name]) => name)}) returning id`) as unknown as [
        { id: string },
      ];
      await sql`insert into openbuch_mail_contents (id, body_sha256, draft_id) values (${id}, ${"a".repeat(64)}, ${bezug.entwurf ?? null})`;
      for (const [i, [name, herkunft]] of dateien.entries())
        await sql`insert into openbuch_mail_content_files (mail_id, position, filename, mime_type, sha256, size, herkunft)
          values (${id}, ${i + 1}, ${name}, 'application/pdf', ${"b".repeat(64)}, 10, ${herkunft})`;
      return id;
    };
    const id = await mail("angebot", { quote: q.id }, "<1@x>", [
      ["Angebot.pdf", "beleg"],
      ["Vertrag.pdf", "unterlage"],
    ]);
    await mail("entwurf", { entwurf: q.id }, "<2@x>", [["Entwurf.pdf", "beleg"]]);
    for (const nummer of ["M1", "M2"]) await mail("mahnung", { contact: kunde }, "<3@x>", [[`${nummer}.pdf`, "beleg"]]);

    const { eintraege, anzahl } = await verlauf({ gruppe: "mails" });
    expect(anzahl).toMatchObject({ mails: 3 });
    expect(new Set(eintraege.map((e) => e.titel))).toEqual(new Set(["2 Mahnungen in einer E-Mail", "Entwurf per E-Mail", "Angebot per E-Mail"]));
    expect(eintraege.find((e) => e.titel === "Entwurf per E-Mail")).toMatchObject({ pfad: `/angebote/${q.id}`, dateien: [{ name: "Entwurf.pdf" }] });
    expect(eintraege.find((e) => e.id === id)!.dateien).toEqual([
      { name: "Angebot.pdf", pfad: `/api/gesendet/${id}/1` },
      { name: "Vertrag.pdf", pfad: `/api/gesendet/${id}/2` },
    ]);
    // Ohne das Recht an Kontakten bleibt der Name der Unterlage verborgen
    const verkauf = betrachter({ id: OLE, role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "lesen" } });
    const ohne = await p.ladeVerlauf(verkauf, kunde, { ...ALLES, gruppe: "mails" }, today());
    expect(ohne.eintraege.find((e) => e.id === id)!.dateien[1]).toEqual({ name: "Unterlage am Kontakt", pfad: null });
  });

  it("blättert lückenlos und ohne Doppelte", async () => {
    await sql`insert into contact_notes (contact_id, text, created_by, created_at)
      select ${kunde}, 'Notiz ' || n, ${LENA}, now() - (n / 3) * interval '1 day' from generate_series(1, 47) n`;
    const seiten: string[][] = [];
    let nach: string | null = null; // let: wandert mit jeder Seite weiter
    do {
      const seite: Awaited<ReturnType<typeof verlauf>> = await verlauf({ nach });
      seiten.push(seite.eintraege.map((e) => e.text));
      nach = seite.weiter;
    } while (nach);
    expect(seiten.map((s) => s.length)).toEqual([20, 20, 7]);
    expect(new Set(seiten.flat()).size).toBe(47);
    expect(p.istStelle("2026-01-01|x|y")).toBe(false);
  });

  it("zieht mit einem zusammengeführten Kontakt um, auch Aufgaben und Tags", async () => {
    const doppelt = (
      await m.kontakte.createContact(ACTOR, {
        kundennummer: "",
        name: "E. Beispiel",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
    const q = await angebot(m, doppelt);
    await p.legeAufgabeAn(lena, aufgabe({ contactId: doppelt, titel: "Anrufen" }));
    await m.kontakte.kontakteZusammenfuehren(ACTOR, { ziel: kunde, quelle: doppelt });
    expect((await verlauf()).eintraege.map((e) => e.id)).toContain(q.id);
    expect((await p.offeneAufgabenZuKontakt(lena, kunde)).map((a) => a.titel)).toEqual(["Anrufen"]);
  });

  it("filtert nach Tags aus derselben Liste wie Kontakte und Belege", async () => {
    const q = await angebot(m, kunde);
    const notiz = await m.kontakte.createContactNote(LENA, kunde, "Messe");
    const { db } = await import("../../db/index.ts");
    await db.transaction(async (tx) => {
      await tags.setzeObjektTags(tx, "angebot", q.id, ["Umbau", "Messe 2026"]);
      await tags.setzeObjektTags(tx, "notiz", notiz, ["Messe 2026"]);
    });
    const liste = await tags.listTags();
    const messe = liste.find((t) => t.name === "Messe 2026")!;
    expect(messe).toMatchObject({ eintraege: 2 });
    expect((await verlauf({ tags: [messe.id] })).eintraege.map((e) => e.id).sort()).toEqual([q.id, notiz].sort());
    await db.transaction((tx) => tags.setzeObjektTags(tx, "angebot", q.id, ["Umbau"]));
    expect((await verlauf({ tags: [messe.id] })).eintraege.map((e) => e.id)).toEqual([notiz]);
    expect((await verlauf()).eintraege.find((e) => e.id === q.id)!.tags.map((t) => t.name)).toEqual(["Umbau"]);
  });

  it("gibt eine Aufgabe weiter, erinnert einmal und nimmt mit dem Abhaken alles zurück", async () => {
    const q = await angebot(m, kunde);
    const heute = today();
    const id = await p.legeAufgabeAn(
      lena,
      aufgabe({
        titel: "Nachfassen",
        beleg: { art: "angebot", id: q.id },
        zustaendig: OLE,
        faelligAm: heute,
        erinnern: { date: heute, hour: 0 },
        tags: ["Umbau"],
      }),
    );
    expect(await p.ladeAufgabe(ole, id)).toMatchObject({
      contactId: kunde,
      kontakt: "Erika Beispiel",
      zustaendigName: "Ole Muster",
      beleg: { art: "angebot", titel: `Angebot ${q.number}`, pfad: `/angebote/${q.id}` },
      tags: [{ name: "Umbau" }],
    });
    await p.erinnereAnAufgaben();
    await p.erinnereAnAufgaben();
    const beiOle = await meldungen.ladeBenachrichtigungen(ole);
    expect(beiOle.map(({ art, titel }) => [art, titel]).sort()).toEqual([
      ["aufgabe", "Neue Aufgabe: Nachfassen"],
      ["erinnerung", "Aufgabe: Nachfassen"],
    ]);
    expect(await meldungen.ladeBenachrichtigungen(lena)).toEqual([]);
    expect((await p.aufgabenKarte(ole, "offen")).aufgaben.map((a) => a.id)).toEqual([id]);
    // Auf Lenas Übersicht steht nicht, was Ole gehört
    expect(await p.aufgabenKarte(lena, "offen")).toEqual({ aufgaben: [], offen: 0 });
    await p.setzeErledigt(ole, id, true);
    expect(await meldungen.ungelesen(ole)).toBe(0);
    expect((await p.listeAufgaben(lena, { stand: "erledigt", zustaendig: null, tags: [], suche: "nachf" })).map((a) => a.id)).toEqual([id]);
    await p.setzeErledigt(lena, id, false);
    await p.loescheAufgabe(lena, id);
    await expect(p.setzeErledigt(lena, id, true)).rejects.toThrow("gibt es nicht mehr");
  });

  it("gibt Aufgaben nur an Zugänge, die sich anmelden können", async () => {
    await expect(p.legeAufgabeAn(lena, aufgabe({ zustaendig: "niemand" }))).rejects.toThrow("keine Aufgaben bekommen");
    await sql`update "user" set locked_at = now() where id = ${OLE}`;
    await expect(p.legeAufgabeAn(lena, aufgabe({ zustaendig: OLE }))).rejects.toThrow("keine Aufgaben bekommen");
  });

  it("lässt eine Aufgabe nicht liegen, wenn ihr Zugang gesperrt wird", async () => {
    const heute = today();
    const angaben = aufgabe({ titel: "Rückruf", zustaendig: OLE, faelligAm: heute, erinnern: { date: heute, hour: 0 } });
    const id = await p.legeAufgabeAn(lena, angaben);
    expect((await p.aufgabenKarte(lena, "offen")).offen).toBe(0);
    await sql`update "user" set locked_at = now() where id = ${OLE}`;
    // Sie zählt bei den anderen wie eine, die noch niemand hat, und erinnert die, die sie angelegt hat
    expect((await p.aufgabenKarte(lena, "offen")).aufgaben.map((a) => [a.id, a.zustaendigGesperrt])).toEqual([[id, true]]);
    await p.erinnereAnAufgaben();
    const [erinnerung] = await meldungen.ladeBenachrichtigungen(lena);
    expect(erinnerung).toMatchObject({ titel: "Aufgabe: Rückruf", text: expect.stringContaining("Ole Muster kann sie nicht mehr erledigen") });
    // Ändern geht, ohne sie erst jemand anderem zu geben
    const { stand } = (await p.ladeAufgabe(lena, id))!;
    await p.aendereAufgabe(lena, id, { ...angaben, text: "Nummer steht im Angebot" }, stand);
    expect(await p.ladeAufgabe(lena, id)).toMatchObject({ text: "Nummer steht im Angebot", zustaendig: OLE });
  });

  it("erinnert die Inhaber, wenn auch der Zugang gesperrt ist, der die Aufgabe angelegt hat", async () => {
    const heute = today();
    await p.legeAufgabeAn(ole, aufgabe({ titel: "Rückruf", erinnern: { date: heute, hour: 0 } }));
    await sql`update "user" set locked_at = now() where id = ${OLE}`;
    await p.erinnereAnAufgaben();
    expect((await meldungen.ladeBenachrichtigungen(lena)).map((n) => n.titel)).toEqual(["Aufgabe: Rückruf"]);
  });

  it("nimmt beim Weitergeben zurück, was der Vorige noch gemeldet bekam", async () => {
    const heute = today();
    const angaben = aufgabe({ titel: "Rückruf", zustaendig: OLE, erinnern: { date: heute, hour: 0 } });
    const id = await p.legeAufgabeAn(lena, angaben);
    await p.erinnereAnAufgaben();
    expect(await meldungen.ladeBenachrichtigungen(ole)).toHaveLength(2);
    await p.aendereAufgabe(lena, id, { ...angaben, zustaendig: LENA }, (await p.ladeAufgabe(lena, id))!.stand);
    expect(await meldungen.ladeBenachrichtigungen(ole)).toEqual([]);
    expect(await sql`select 1 from openbuch_benachrichtigungen where mail_offen or push_offen`).toHaveLength(0);
    // Kommt sie zurück, erfährt er es wieder
    await p.aendereAufgabe(lena, id, angaben, (await p.ladeAufgabe(lena, id))!.stand);
    expect((await meldungen.ladeBenachrichtigungen(ole)).map((n) => n.titel)).toEqual(["Neue Aufgabe: Rückruf"]);
  });

  it("speichert eine Aufgabe nicht über eine Änderung, die jemand anderes inzwischen gemacht hat", async () => {
    const id = await p.legeAufgabeAn(lena, aufgabe({ titel: "Rückruf" }));
    const { stand } = (await p.ladeAufgabe(lena, id))!;
    await p.aendereAufgabe(ole, id, aufgabe({ titel: "Rückruf bis Freitag" }), stand);
    await expect(p.aendereAufgabe(lena, id, aufgabe({ titel: "Rückruf am Montag" }), stand)).rejects.toThrow("inzwischen jemand geändert");
    expect(await p.ladeAufgabe(lena, id)).toMatchObject({ titel: "Rückruf bis Freitag" });
    const danach = (await p.ladeAufgabe(lena, id))!.stand;
    await p.setzeEintragTags(ole, { art: "aufgabe", id, tags: ["Umbau"] });
    await expect(p.aendereAufgabe(lena, id, aufgabe({ titel: "Rückruf" }), danach)).rejects.toThrow("inzwischen jemand geändert");
    await p.aendereAufgabe(lena, id, aufgabe({ titel: "Rückruf am Montag" }), (await p.ladeAufgabe(lena, id))!.stand);
  });

  it("folgt mit einer Aufgabe dem Beleg, wenn dessen Lieferant berichtigt wird", async () => {
    const [anderer] = await sql`insert into contacts (name) values ('Muster Holzhandel') returning id`;
    const [beleg] = await sql`insert into documents (sha256, filename, mime_type, size, invoice_number, supplier_contact_id, document_date, gross)
      values (${"c".repeat(64)}, 'beleg.pdf', 'application/pdf', 10, 'LI-8', ${kunde}, ${today()}, 11900) returning id`;
    const id = await p.legeAufgabeAn(lena, aufgabe({ titel: "Gutschrift anfordern", beleg: { art: "beleg", id: beleg!.id } }));
    expect((await p.offeneAufgabenZuKontakt(lena, kunde)).map((a) => a.id)).toEqual([id]);
    await sql`update documents set supplier_contact_id = ${anderer!.id} where id = ${beleg!.id}`;
    expect(await p.offeneAufgabenZuKontakt(lena, kunde)).toEqual([]);
    expect((await p.offeneAufgabenZuKontakt(lena, anderer!.id)).map((a) => a.kontakt)).toEqual(["Muster Holzhandel"]);
    await p.setzeErledigt(lena, id, true);
    expect((await verlauf()).eintraege.filter((e) => e.art === "aufgabe")).toEqual([]);
    expect((await verlauf({}, anderer!.id)).eintraege.filter((e) => e.art === "aufgabe").map((e) => e.id)).toEqual([id]);
  });

  it("schreibt Kommentare intern, meldet sie Genannten und Beteiligten und lässt nur den Autor ändern", async () => {
    const q = await angebot(m, kunde);
    const bezug = { art: "angebot", id: q.id } as const;
    const id = await p.schreibeKommentar(lena, { bezug, text: "@Ole schaust du auf den Preis?" });
    const [meldung] = await meldungen.ladeBenachrichtigungen(ole);
    expect(meldung).toMatchObject({ titel: `Lena Beispiel zu Angebot ${q.number}`, text: "@Ole schaust du auf den Preis?", pfad: `/angebote/${q.id}` });
    await p.schreibeKommentar(ole, { bezug, text: "Passt." });
    expect((await meldungen.ladeBenachrichtigungen(lena)).map((n) => n.text)).toEqual(["Passt."]);
    await expect(p.aendereKommentar(OLE, { id, text: "Anders" })).rejects.toThrow("gibt es nicht mehr");
    await p.aendereKommentar(LENA, { id, text: "Erledigt" });
    const liste = await p.listeKommentare(lena, bezug);
    expect(liste.map(({ text, name, geaendertAt }) => [text, name, geaendertAt !== null])).toEqual([
      ["Erledigt", "Lena Beispiel", true],
      ["Passt.", "Ole Muster", false],
    ]);
    await p.loescheKommentar(ole, id);
    const [spur] = await sql`select old_value ->> 'text' as text from audit_log where table_name = 'openbuch_kommentare' and action = 'DELETE'`;
    expect(spur!.text).toBe("Erledigt");
    await expect(p.schreibeKommentar(lena, { bezug: { art: "rechnung", id: crypto.randomUUID() }, text: "?" })).rejects.toThrow("gibt es nicht mehr");
  });

  it("zeigt Aufgaben im Kalender nur mit dem Zusatz zum Link, die eigenen und die ohne Zuständige", async () => {
    await sql`update company set calendar_token_responsible_id = ${LENA}`;
    const faelligAm = addDays(today(), 3);
    await p.legeAufgabeAn(lena, aufgabe({ titel: "Meine", contactId: kunde, faelligAm, zustaendig: LENA }));
    await p.legeAufgabeAn(lena, aufgabe({ titel: "Offene", faelligAm }));
    await p.legeAufgabeAn(lena, aufgabe({ titel: "Oles", faelligAm, zustaendig: OLE }));
    await p.legeAufgabeAn(lena, aufgabe({ titel: "Ohne Datum", zustaendig: LENA }));
    const termine = await p.aufgabenFuerKalender("geheim", p.aufgabenZusatz("geheim"));
    expect(termine.map((t) => [t.titel, t.datum, t.detail]).sort()).toEqual([
      ["Aufgabe: Meine", faelligAm, "Erika Beispiel"],
      ["Aufgabe: Offene", faelligAm, ""],
    ]);
    const { fristenToIcs } = await import("../finanzamt/index.ts");
    expect(fristenToIcs(termine, "https://buch.example")).toContain("SUMMARY:Aufgabe: Meine");
    for (const falsch of ["", "1", p.aufgabenZusatz("anderes")]) expect(await p.aufgabenFuerKalender("geheim", falsch)).toEqual([]);
  });

  it("schlägt vor, bei einem Angebot ohne Antwort nachzufassen, bis eine Aufgabe da ist oder jemand ablehnt", async () => {
    const alt = await angebot(m, kunde, { issueDate: addDays(today(), -8), validUntil: addDays(today(), 10) });
    await angebot(m, kunde);
    const vorschlaege = await p.nachfassVorschlaege(today(), kunde);
    expect(vorschlaege).toMatchObject([{ quoteId: alt.id, number: alt.number, contactId: kunde }]);
    const id = await p.legeAufgabeAn(lena, aufgabe({ beleg: { art: "angebot", id: alt.id } }));
    expect(await p.nachfassVorschlaege(today())).toEqual([]);
    await p.loescheAufgabe(lena, id);
    expect(await p.nachfassVorschlaege(today())).toHaveLength(1);
    await p.verwerfeVorschlag(LENA, alt.id);
    await p.verwerfeVorschlag(LENA, alt.id);
    expect(await p.nachfassVorschlaege(today())).toEqual([]);
  });
});
