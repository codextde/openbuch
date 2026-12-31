import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rechte } from "../../../openbuch/rechte/bereiche.ts";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Neuigkeiten von den Konten: einmal je Umsatz, nach den Grenzen jeder Person, nie zu Löhnen (Postgres). Alle Daten sind erfunden */

const LENA = "nutzer-lena";
const OLE = "nutzer-ole";
const HEUTE = "2026-12-29";
const EIGEN = "DE89370400440532013000";
const LOHN = "DE02120300000000202051";

describe.skipIf(!testDatabaseUrl)("Meldungen zu den Konten (Postgres)", () => {
  let sql: postgres.Sql;
  let b: typeof import("./index.ts");
  // let: beforeEach legt sie je Test neu an
  let konto: string;
  let importId: string;

  interface Umsatz {
    betrag: number;
    name?: string;
    iban?: string;
    zweck?: string;
    typ?: string;
    tag?: string;
    kontoId?: string;
  }
  const umsatz = async ({ betrag, name = "Beispiel GmbH", iban = "", zweck = "", typ = "", tag = HEUTE, kontoId = konto }: Umsatz) =>
    (
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, type, dedup_hash)
      values (${kontoId}, ${importId}, ${tag}, ${betrag}, ${name}, ${iban}, ${zweck}, ${typ}, ${crypto.randomUUID()}) returning id`
    )[0]!.id as string;
  const titel = async (person = LENA) =>
    (await b.ladeBenachrichtigungen(betrachter({ id: person, role: "inhaber" }))).map((n) => n.titel.replaceAll("\u00a0", " ")).sort();
  const wahl = async (werte: Partial<Awaited<ReturnType<typeof b.wahlFuerFormular>>>, person = LENA) =>
    b.speichereWahl(person, { ...(await b.wahlFuerFormular(person)), ...werte });
  const inApp = { app: true, mail: false, push: false };

  beforeAll(async () => {
    sql = await setupTestDb();
    b = await import("./index.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_benachrichtigung_umsaetze, openbuch_benachrichtigung_kontostand,
      abruf_laeufe, bank_connections, documents, employees, bank_transactions, bank_imports, bank_accounts, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber')`;
    // Einen zweiten Inhaber gibt es nur mit eingelöster Einladung (0612)
    await sql`insert into invitations (label, role, token_hash, expires_at, created_by, accepted_at, accepted_email)
      values ('Ole', 'inhaber', 'hash-ole', now() + interval '1 day', ${LENA}, now(), 'ole@example.invalid')`;
    await sql`insert into "user" (id, name, email, role) values (${OLE}, 'Ole Muster', 'ole@example.invalid', 'inhaber')`;
    konto = (await sql`insert into bank_accounts (name, iban, purpose) values ('Geschäftskonto', ${EIGEN}, 'geschaeft') returning id`)[0]!.id;
    importId = (
      await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${konto}, 'a.csv', 'sha-a', 'csv', 0, 0) returning id`
    )[0]!.id;
  });

  it("meldet jeden neuen Umsatz einmal, mit den Grenzen jeder Person", async () => {
    await wahl({ eingangAb: 200_00 }, OLE);
    const id = await umsatz({ betrag: 119_00, zweck: "RE-2026-0042" });
    await umsatz({ betrag: 238_00, name: "Muster KG" });
    await b.meldeGeld(HEUTE);
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["119,00 € eingegangen von Beispiel GmbH", "238,00 € eingegangen von Muster KG"]);
    expect(await titel(OLE)).toEqual(["238,00 € eingegangen von Muster KG"]);
    expect((await b.ladeBenachrichtigungen(betrachter({ id: LENA, role: "inhaber" }))).map((n) => n.pfad)).toContain(
      `/bank?konto=${konto}&filter=alle&umsatz=${id}#umsatz-panel`,
    );
  });

  it("schweigt über Löhne, eigene Umbuchungen, private Konten und alte Umsätze", async () => {
    await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, iban)
      values (1, 'Erika', 'Mustermann', '1988-05-12', 'beschaeftigt', 450000, '2026-01-01', ${LOHN})`;
    const [privat] = await sql`insert into bank_accounts (name, iban, purpose) values ('Privat', 'DE75512108001245126199', 'privat') returning id`;
    await umsatz({ betrag: -3200_00, name: "Erika Mustermann", iban: LOHN, zweck: "Dezember" });
    await umsatz({ betrag: -3100_00, name: "Max Muster", zweck: "Gehalt Dezember" });
    // Der Name einer Mitarbeiterin im Text, etwa bei einer Zahlung an ihre Bausparkasse
    await umsatz({ betrag: -2900_00, name: "Bausparkasse Beispiel", zweck: "Vertrag 4711 Mustermann, Erika" });
    await sql`insert into openbuch_krankenkassen (name, betriebsnummer, iban) values ('Beispielkasse', '12345674', 'DE40500105175407324931')`;
    await umsatz({ betrag: -2800_00, name: "Beispielkasse", iban: "DE40500105175407324931", zweck: "Dezember" });
    await umsatz({ betrag: -3000_00, zweck: "Monatsgehalt" });
    await umsatz({ betrag: -2700_00, name: "Finanzamt Regensburg", zweck: "LSt 12/2026" });
    await umsatz({ betrag: 5000_00, iban: EIGEN });
    await umsatz({ betrag: 700_00, kontoId: privat!.id });
    await umsatz({ betrag: 800_00, tag: "2026-12-10" });
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual([]);
  });

  it("schweigt über Umbuchungen zwischen eigenen Konten, auch wenn keine IBAN dabeisteht", async () => {
    const neuesKonto = async (platz: number, name: string, zweck: string, anbieter: string | null = null) =>
      (await sql`insert into bank_accounts (name, purpose, provider, ledger_index) values (${name}, ${zweck}, ${anbieter}, ${platz}) returning id`)[0]!
        .id as string;
    const karte = await neuesKonto(1, "Kreditkarte", "kreditkarte");
    const paypal = await neuesKonto(2, "PayPal", "zahlungsdienstleister", "paypal");
    await umsatz({ betrag: 5000_00, iban: "de89 3704 0044 0532 0130 00" });
    // Abrechnung der Kreditkarte auf beiden Konten
    await umsatz({ betrag: -2400_00, name: "Beispielbank", zweck: "Kreditkartenabrechnung 12/2026" });
    await umsatz({ betrag: 2400_00, name: "", zweck: "Ausgleich Kreditkartenabrechnung", kontoId: karte });
    await umsatz({ betrag: 1800_00, name: "PayPal Europe S.a.r.l.", zweck: "PayPal Abbuchung vom PayPal-Konto" });
    await umsatz({ betrag: -1800_00, name: "", zweck: "Abbuchung auf Bankkonto", typ: "Auszahlung", kontoId: paypal });
    // Eine Umbuchung, die OpenBuch überwiesen hat, nennt nur seine Referenz
    const [ziel] = await sql`insert into bank_accounts (name, purpose, iban) values ('Rücklage', 'ruecklage', 'DE75512108001245126199') returning id`;
    const [datei] = await sql`insert into sepa_transfers (bank_account_id, message_id, execution_date, number_of_transactions, control_sum, xml)
      values (${konto}, 'HABEN-0000000000000001', ${HEUTE}, 1, 300000, '<x/>') returning id`;
    await sql`insert into openbuch_ueberweisung_posten (transfer_id, end_to_end_id, art, ausfuehrung, betrag, empfaenger, iban, nach_konto_id)
      values (${datei!.id}, 'HABEN-00000000000000A1', 'eigen', ${HEUTE}, 300000, 'Rücklage', 'DE75512108001245126199', ${ziel!.id})`;
    await umsatz({ betrag: -3000_00, name: "Rücklage", zweck: "Steuern Q4 EREF+HABEN-00000000000000A1" });
    // Ein Einkauf mit PayPal ist keine Umbuchung, solange PayPal keine Gegenseite zeigt
    await umsatz({ betrag: -1500_00, name: "PayPal Europe S.a.r.l.", zweck: "Ihr Einkauf bei Beispielshop" });
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["1.500,00 € abgebucht für PayPal Europe S.a.r.l."]);
  });

  it("meldet einen Umsatz nicht ein zweites Mal, den die Bank vielleicht doppelt liefert, bis jemand ihn bestätigt", async () => {
    const erster = await umsatz({ betrag: 119_00, zweck: "RE-2026-0042" });
    await b.meldeGeld(HEUTE);
    importId = (
      await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${konto}, 'b.csv', 'sha-b', 'csv', 0, 0) returning id`
    )[0]!.id;
    const zweiter = await umsatz({ betrag: 119_00, zweck: "RE-2026-0042 Beispiel" });
    const [verdacht] = await sql`insert into bank_duplicate_reviews (transaction_id, original_transaction_id) values (${zweiter}, ${erster}) returning id`;
    await b.meldeGeld(HEUTE);
    expect(await titel()).toHaveLength(1);
    await sql`insert into bank_duplicate_decisions (review_id, decision) values (${verdacht!.id}, 'distinct')`;
    await b.meldeGeld(HEUTE);
    expect(await titel()).toHaveLength(2);
  });

  it("fragt nach dem Beleg einer Kartenzahlung, solange keiner über den Betrag daliegt", async () => {
    await wahl({ wege: { karte: inApp } });
    await sql`insert into documents (filename, mime_type, size, sha256, gross, document_date) values ('bon.jpg', 'image/jpeg', 1, 'sha-bon', 1290, '2026-12-28')`;
    await umsatz({ betrag: -12_90, name: "Baumarkt", typ: "Kartenzahlung" });
    await umsatz({ betrag: -47_11, name: "Tankstelle", typ: "Kartenzahlung" });
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["Beleg fehlt: 47,11 € bei Tankstelle"]);
    // Ab Werk kommt die Kartenzahlung nur aufs Gerät: ohne Eintrag unter der Glocke
    expect(await titel(OLE)).toEqual([]);
    expect(await sql`select user_id, push_offen from openbuch_benachrichtigungen where art = 'karte' order by user_id`).toMatchObject([
      { push_offen: false },
      { push_offen: true },
    ]);
  });

  it("fasst mehr als drei auf einmal in einer Zeile zusammen", async () => {
    for (const nr of [1, 2, 3, 4]) await umsatz({ betrag: nr * 100_00, name: `Kunde ${nr}` });
    await umsatz({ betrag: -19_00, typ: "Rücklastschrift", name: "Kunde 5" });
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["4 Zahlungseingänge, zusammen 1.000,00 €", "Rücklastschrift: 19,00 € von Kunde 5"]);
  });

  it("meldet einen niedrigen Stand beim Unterschreiten und nach einer Erholung wieder", async () => {
    await wahl({ standUnter: 500_00 });
    const stand = (cent: number) => sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped, period_to, closing_balance)
      values (${konto}, 'stand.csv', ${crypto.randomUUID()}, 'csv', 0, 0, ${HEUTE}, ${cent})`;
    await stand(499_00);
    await b.meldeGeld(HEUTE);
    await stand(300_00);
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["Geschäftskonto: noch 499,00 €"]);
    await stand(900_00);
    await b.meldeGeld(HEUTE);
    await stand(100_00);
    await b.meldeGeld(HEUTE);
    expect(await titel()).toEqual(["Geschäftskonto: noch 100,00 €", "Geschäftskonto: noch 499,00 €"]);
    expect(await titel(OLE)).toEqual([]);
  });

  it("nennt einen stockenden Abruf einmal", async () => {
    const accounts = JSON.stringify([{ uid: "a", iban: EIGEN, name: "Geschäftskonto", bankAccountId: konto, syncedTo: null }]);
    const [v] = await sql`insert into bank_connections (aspsp_name, aspsp_country, psu_type, status, accounts, valid_until)
      values ('Testbank', 'DE', 'business', 'aktiv', ${accounts}::jsonb, '2027-06-30T12:00:00Z') returning id`;
    await sql`insert into abruf_laeufe (anbieter, verbindung_id, verbindung_name, ausloeser, gestartet_am, beendet_am, ergebnis, meldung)
      values ('bank', ${v!.id}, 'Testbank', 'zeitplan', '2026-12-26T07:00:00Z', '2026-12-26T07:00:00Z', 'fehler', 'HTTP 503')`;
    await b.meldeGeld(HEUTE);
    await b.meldeGeld("2026-12-30");
    expect(await titel()).toEqual(["Testbank liefert keine Umsätze"]);
  });

  it("meldet Mitarbeitern Umsätze nur mit dem Recht „Bank“ und gestörte Zugänge nur Inhabern", async () => {
    const jan = "nutzer-jan";
    await sql`insert into "user" (id, name, email, role) values (${jan}, 'Jan Muster', 'jan@example.invalid', 'mitarbeiter')`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values (${jan}, 'belege', 'bearbeiten')`;
    await umsatz({ betrag: 119_00 });
    await b.meldeGeld(HEUTE);
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values (${jan}, 'bank', 'lesen')`;
    await umsatz({ betrag: 238_00 });
    await b.meldeGeld(HEUTE);
    expect(await sql`select titel from openbuch_benachrichtigungen where user_id = ${jan}`).toMatchObject([{ titel: expect.stringContaining("238,00") }]);
    const arten = (rechte: Rechte) => b.artenFuer(betrachter({ id: jan, role: "mitarbeiter", rechte }));
    expect(arten({ bank: "bearbeiten" })).toEqual([
      "aufgabe",
      "erinnerung",
      "kommentar",
      "eingang",
      "ausgang",
      "karte",
      "ruecklastschrift",
      "stand",
      "morgens",
      "montags",
    ]);
    // Wer nirgends bearbeitet, bekommt keine Aufgaben
    expect(arten({ belege: "lesen" })).toEqual(["kommentar", "beleg", "postfach", "morgens", "montags"]);
  });

  it("nimmt als Grenze nur ganze Cent", async () => {
    await expect(wahl({ eingangAb: 1.5 })).rejects.toThrow();
  });
});
