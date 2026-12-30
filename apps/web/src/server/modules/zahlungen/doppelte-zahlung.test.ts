import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { auswahlAus } from "./test-auswahl.ts";

const KONTO_IBAN = "DE89370400440532013000";
const LIEFERANT_IBAN = "DE02120300000000202051";
const NEUE_IBAN = "AT611904300234573201";
const actor = "test-user";
// Mittwoch
const now = new Date("2026-09-16T08:00:00Z");

/** Aus der Prüfung vor dem Senden: Wege, auf denen Geld doppelt oder an das falsche Konto ging */
describe.skipIf(!testDatabaseUrl)("Überweisungen: nichts doppelt, nichts an ein anderes Ziel (Postgres)", () => {
  let zahlungen: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let belege: typeof import("../belege/index.ts");
  let sql: postgres.Sql;
  let konto: { id: string };
  let zaehler = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    zahlungen = await import("./index.ts");
    bank = await import("../bank/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    belege = await import("../belege/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, openbuch_ueberweisungsvorlagen,
      openbuch_zahlung_erledigt, openbuch_iban_sperren, openbuch_steuerwege, sepa_transfer_items, sepa_transfers, write_offs, allocations,
      bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Müller & Söhne Design', 'Musterstraße 1', '93047', 'Regensburg', 'a@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    konto = await bank.createAccount(actor, { name: "Geschäftskonto", iban: KONTO_IBAN });
  });

  const lieferant = (name = "Büro GmbH", iban = LIEFERANT_IBAN) => {
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    return stammdaten.createContact(actor, { ...leer, name, iban, isCustomer: false, isSupplier: true });
  };

  /** Gebuchter Beleg über 119,00 €; dieselbe Nummer noch einmal hochgeladen ist ein eigener Beleg */
  async function beleg(contactId: string | null, nummer: string, supplierName = "Büro GmbH") {
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++zaehler]), filename: `b-${zaehler}.jpg` });
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName,
        supplierUstId: "",
        supplierContactId: contactId,
        invoiceNumber: nummer,
        documentDate: "2026-09-10",
        dueDate: "2026-09-24",
        category: "buero",
        payment: "bank",
        note: "",
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await belege.bookDocument(actor, id);
    return id;
  }
  const mitSkonto = async (id: string) =>
    bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: false, iban: LIEFERANT_IBAN, skonto: { percent: 200, days: 10, base: null } });

  const frei = (teil: object = {}) =>
    zahlungen.freieUeberweisungSpeichern(
      actor,
      zahlungen.freieUeberweisungSchema.parse({
        id: null,
        empfaenger: "Vermieter",
        iban: LIEFERANT_IBAN,
        betrag: 80_000,
        zweck: "Miete",
        faellig: null,
        ...teil,
      }),
    );
  const liste = (zeitpunkt = now) => zahlungen.vorbereiteteZahlungen(zeitpunkt);
  const zeile = async (id: string) => (await liste()).find((z) => z.beleg?.documentId === id);
  const datei = (items: object[], teil: object = {}) =>
    zahlungen.ueberweisungsdateiErzeugen(actor, zahlungen.auswahlSchema.parse({ bankAccountId: konto.id, executionDate: "2026-09-17", items, ...teil }), now);
  const erzeugen = async (keys: string[], teil: object = {}) => datei(auswahlAus(await liste(), keys), teil);
  const erzeugt = () => zahlungen.erzeugteUeberweisungen({});

  // Der Auszug kommt nach der Datei, und die trägt den Zeitpunkt der Datenbank
  const buchungstag = new Date().toISOString().slice(0, 10);
  /** Abbuchung, wie sie eine Bank ohne Referenz der Überweisung bucht */
  const abbuchung = async (betrag: number) => {
    const n = ++zaehler;
    const [auszug] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
      values (${konto.id}, 'umsaetze.csv', ${`s${n}`}, 'csv', ${buchungstag}, ${buchungstag}, 1, 0) returning id`;
    const [tx] = await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash)
      values (${konto.id}, ${auszug!.id}, ${buchungstag}, ${-betrag}, 'Büro GmbH', 'Rechnung', ${`k${n}`}) returning id`;
    return tx!.id as string;
  };
  const zuordnen = async (documentId: string, betrag: number) =>
    bank.allocate(actor, { transactionId: await abbuchung(betrag), offen: -betrag, kind: "document", documentId, amount: -betrag });

  it("zählt abgezogenes Skonto zur Überweisung: Der Rest kommt nicht als offen zurück", async () => {
    const kontakt = await lieferant();
    const id = await beleg(kontakt.id, "R-1");
    await mitSkonto(id);
    const key = `beleg:${id}`;
    await datei(auswahlAus(await liste(), [key], "2026-09-17"));
    expect((await erzeugt())[0]).toMatchObject({ betrag: 11_662, skonto: 238 });
    expect(await zeile(id)).toMatchObject({ betrag: 11_900, beleg: { offen: 11_900, unterwegs: 11_900 } });
    expect(await zahlungen.belegZahlstand(id, 11_900, 11_900)).toMatchObject({ unterwegs: 11_662, skonto: 238, rest: 0 });
    await expect(erzeugen([key])).rejects.toThrow("schon unterwegs");
    // Erst „nicht ausgeführt“ macht alles wieder offen, auch das Skonto
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: (await erzeugt())[0]!.endToEndId, vermerk: "nicht_ausgefuehrt" });
    expect(await zeile(id)).toMatchObject({ betrag: 11_900, beleg: { unterwegs: 0 } });
  });

  it("bietet Skonto weiter an, wenn nur Zweck oder Termin geändert ist, bei einer Teilzahlung nicht", async () => {
    const kontakt = await lieferant();
    const id = await beleg(kontakt.id, "R-1");
    await mitSkonto(id);
    const speichern = (teil: object) =>
      zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 11_900, zweck: "", faellig: null, notiz: "", ...teil });
    await speichern({ zweck: "Kunde 4711" });
    expect((await zeile(id))!.beleg!.skontoTerms).toEqual([{ percent: 200, days: 10 }]);
    await speichern({ faellig: "2026-09-18" });
    expect((await zeile(id))!.beleg!.skontoTerms).toHaveLength(1);
    await speichern({ betrag: 5_000 });
    expect((await zeile(id))!.beleg!.skontoTerms).toEqual([]);
  });

  it("erkennt eine stornierte und noch einmal hochgeladene Rechnung an Nummer und Lieferant oder IBAN", async () => {
    const kontakt = await lieferant();
    const alt = await beleg(kontakt.id, "RE 2026-0815");
    await erzeugen([`beleg:${alt}`]);
    await belege.cancelDocument(actor, alt, { reason: "Falsche Kategorie", allocationIds: [] }, "2026-09-16");
    // Kein Verweis auf den alten Beleg, die Nummer anders geschrieben
    const neu = await beleg(kontakt.id, "RE-2026/0815");
    expect(await zeile(neu)).toMatchObject({ beleg: { unterwegs: 11_900 } });
    await expect(erzeugen([`beleg:${neu}`])).rejects.toThrow("schon unterwegs");
    await belege.cancelDocument(actor, neu, { reason: "Falscher Lieferant", allocationIds: [] }, "2026-09-16");
    // Ein zweiter Kontakt mit anderem Namen, aber derselben IBAN
    const doppelt = await lieferant("Buero Handel", LIEFERANT_IBAN);
    const drittes = await beleg(doppelt.id, "re2026 0815", "Buero Handel");
    expect(await zeile(drittes)).toMatchObject({ beleg: { unterwegs: 11_900 } });
    await belege.cancelDocument(actor, drittes, { reason: "Falscher Lieferant", allocationIds: [] }, "2026-09-16");
    // Unsichtbare Zeichen im Namen und in der Nummer, ein Kontakt mit anderer IBAN
    const kopie = await lieferant("Ganz anders", NEUE_IBAN);
    expect(await zeile(await beleg(kopie.id, "RE\u3164-2026\u200b/0815", "Bü\u200bro GmbH"))).toMatchObject({ beleg: { unterwegs: 11_900 } });
    // Mit berichtigter Nummer fragt OpenBuch nach, auch dann
    const berichtigt = await beleg(kopie.id, "RE-2026-0816", "Büro\u2060 GmbH");
    expect((await zeile(berichtigt))!.rueckfragen).toEqual([expect.stringContaining("Sieht aus wie der stornierte Beleg")]);
    // Dieselbe Nummer bei einem anderen Lieferanten ist eine andere Rechnung
    const andere = await lieferant("Druckerei Lohse", NEUE_IBAN);
    expect(await zeile(await beleg(andere.id, "RE-2026-0815", "Druckerei Lohse"))).toMatchObject({ beleg: { unterwegs: 0 } });
  });

  it("überweist nur, was in der Liste zu sehen war: andere IBAN oder anderer Betrag, und es geht nichts hinaus", async () => {
    const kontakt = await lieferant();
    const id = await beleg(kontakt.id, "R-1");
    const gesehen = auswahlAus(await liste(), [`beleg:${id}`]);
    expect(zahlungen.auswahlSchema.safeParse({ bankAccountId: konto.id, executionDate: "2026-09-17", items: [{ key: `beleg:${id}` }] }).success).toBe(false);
    await sql`update contacts set iban = ${NEUE_IBAN}, bankverbindungen = '[]' where id = ${kontakt.id}`;
    await expect(datei(gesehen)).rejects.toThrow("Die IBAN hat sich geändert");
    const jetzt = auswahlAus(await liste(), [`beleg:${id}`]);
    await zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 5_000, zweck: "", faellig: null, notiz: "" });
    await expect(datei(jetzt)).rejects.toThrow(/Der Betrag ist jetzt 50,00\s€ statt 119,00\s€/);
    expect(await erzeugt()).toEqual([]);
  });

  it("nennt der Kontoauszug keine Referenz, erledigt die Zuordnung über denselben Betrag die Überweisung", async () => {
    const kontakt = await lieferant();
    const id = await beleg(kontakt.id, "R-1");
    await zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 5_000, zweck: "Rate 1", faellig: null, notiz: "" });
    await erzeugen([`beleg:${id}`]);
    expect(await zeile(id)).toMatchObject({ betrag: 6_900, beleg: { unterwegs: 5_000 } });
    await zuordnen(id, 5_000);
    // Die Rate zählt jetzt als bezahlt und nicht mehr zusätzlich als unterwegs
    expect(await zeile(id)).toMatchObject({ betrag: 6_900, beleg: { offen: 6_900, unterwegs: 0 } });
    expect(await erzeugt()).toMatchObject([{ stand: "ausgefuehrt", gebuchtAm: buchungstag }]);
    // Eine zweite Rate über denselben Betrag ist damit nicht erledigt
    await zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 5_000, zweck: "Rate 2", faellig: null, notiz: "" });
    await erzeugen([`beleg:${id}`]);
    expect(await zeile(id)).toMatchObject({ betrag: 1_900, beleg: { offen: 6_900, unterwegs: 5_000 } });
  });

  it("vermerkt „Ausgeführt“, bei einem Beleg erst nach der Zuordnung, und nimmt es zurück", async () => {
    const kontakt = await lieferant();
    const id = await beleg(kontakt.id, "R-1");
    await erzeugen([`beleg:${id}`]);
    const vermerken = async (vermerk: "offen" | "ausgefuehrt") => {
      const [{ endToEndId } = { endToEndId: "" }] = await erzeugt();
      await zahlungen.ausfuehrungVermerken(actor, { endToEndId, vermerk });
    };
    // Sonst stünde der Betrag sofort wieder als offen in der Liste
    await expect(vermerken("ausgefuehrt")).rejects.toThrow("im Bankabgleich zu");
    // Die Bank hat zwei Rechnungen als eine Summe gebucht, hier ist nur ein Teil davon zugeordnet
    await zuordnen(id, 4_000);
    expect(await zeile(id)).toMatchObject({ beleg: { offen: 7_900, unterwegs: 7_900 } });
    await vermerken("ausgefuehrt");
    expect((await erzeugt())[0]!.stand).toBe("ausgefuehrt");
    expect(await zeile(id)).toMatchObject({ betrag: 7_900, beleg: { unterwegs: 0 } });
    await vermerken("offen");
    expect(await zeile(id)).toMatchObject({ beleg: { unterwegs: 7_900 } });
  });

  it("„nicht ausgeführt“ geht nicht, solange eine passende Abbuchung ohne Referenz im Auszug steht", async () => {
    await erzeugen([`frei:${await frei()}`]);
    const [{ endToEndId } = { endToEndId: "" }] = await erzeugt();
    const vermerken = () => zahlungen.ausfuehrungVermerken(actor, { endToEndId, vermerk: "nicht_ausgefuehrt" });
    await abbuchung(80_000);
    await expect(vermerken()).rejects.toThrow(/800,00\s€ abgegangen, das passt dazu/);
  });

  it("nimmt eine anders bezahlte Überweisung aus der Liste, bis jemand den Vermerk zurücknimmt", async () => {
    const id = await frei();
    const key = `frei:${id}`;
    const vermerken = (betrag: number) => zahlungen.alsUeberwiesenVermerken(actor, { key, betrag }, now);
    await expect(vermerken(1)).rejects.toThrow("gerade geändert");
    const gesehen = auswahlAus(await liste(), [key]);
    await vermerken(80_000);
    expect(await liste()).toEqual([]);
    await expect(datei(gesehen)).rejects.toThrow("nicht mehr offen");
    expect(await zahlungen.erledigteZahlungen()).toMatchObject([{ schluessel: key, titel: "Vermieter", betrag: 80_000 }]);
    await zahlungen.erledigtZuruecknehmen(actor, key);
    expect((await liste()).map((z) => z.key)).toEqual([key]);
    expect(await zahlungen.erledigteZahlungen()).toEqual([]);
    // Ein Beleg wird als privat bezahlt oder im Bankabgleich erledigt, sonst fehlte die Buchung
    expect(zahlungen.erledigtSchema.safeParse({ key: "beleg:x", betrag: 1 }).success).toBe(false);
  });

  it("erkennt dieselbe freie Überweisung auch mit unsichtbaren Zeichen im Zweck", async () => {
    await frei();
    await frei({ zweck: "Mie\u3164te" });
    expect((await liste()).map((z) => z.rueckfragen)).toEqual([[expect.stringContaining("zweimal")], [expect.stringContaining("zweimal")]]);
  });

  it("zeigt und überweist den ausgefüllten Verwendungszweck zum Monat der Fälligkeit", async () => {
    const id = await frei({ zweck: "Miete Büro {monat}", faellig: "2026-10-01" });
    expect((await liste())[0]).toMatchObject({ untertitel: "Miete Büro Oktober 2026", zweck: "Miete Büro Oktober 2026" });
    const { id: transferId } = await erzeugen([`frei:${id}`]);
    expect((await bank.sepaTransferFile(transferId))!.xml).toContain("<Ustrd>Miete Buero Oktober 2026</Ustrd>");
  });

  describe("warnt vor einer anderen IBAN als bisher", () => {
    const hinweise = async (zeitpunkt = new Date()) =>
      (await liste(zeitpunkt)).flatMap((z) => z.hinweise.map((h) => h.text).filter((text) => text.includes("IBAN")));

    it("auch wenn der Lieferant des Belegs in einem anderen Kontakt aufgegangen ist", async () => {
      const alt = await lieferant("Büro Alt GmbH");
      const bleibt = await lieferant("Büro GmbH");
      const id = await beleg(alt.id, "R-1", "Büro Alt GmbH");
      await stammdaten.kontakteZusammenfuehren(actor, { ziel: bleibt.id, quelle: alt.id });
      expect(await hinweise()).toEqual([]);
      await sql`update contacts set iban = ${NEUE_IBAN}, bankverbindungen = '[]' where id = ${bleibt.id}`;
      expect(await hinweise()).toEqual([expect.stringMatching(/^IBAN erst seit dem .* im Kontakt, davor eine andere/)]);
      // Wer später freigibt, sieht den Hinweis noch
      const heute = new Date();
      const tag = heute.toISOString().slice(0, 10);
      const items = auswahlAus(await liste(heute), [`beleg:${id}`]);
      await zahlungen.ueberweisungsdateiErzeugen(actor, zahlungen.auswahlSchema.parse({ bankAccountId: konto.id, executionDate: tag, items }), heute);
      expect((await sql`select hinweise from openbuch_ueberweisung_posten`)[0]!.hinweise).toEqual([expect.stringContaining("davor eine andere")]);
    });

    it("beim Finanzamt und in einer Vorlage", async () => {
      const weg = (iban: string) =>
        zahlungen.steuerwegSpeichern(
          actor,
          zahlungen.steuerwegSchema.parse({
            steuer: "est",
            ueberweisung: true,
            ab: "2026-01-01",
            empfaenger: "Finanzamt",
            iban,
            kennung: "198",
            betrag: 5_000,
          }),
        );
      await weg(LIEFERANT_IBAN);
      expect(await hinweise()).toEqual([]);
      await weg(NEUE_IBAN);
      expect(await hinweise()).toEqual([expect.stringContaining("in den Einstellungen, davor eine andere")]);
      await weg(LIEFERANT_IBAN);
      await sql`delete from openbuch_steuerwege`;

      const vorlage = { id: null, name: "Miete", empfaenger: "Vermieter", iban: LIEFERANT_IBAN, betrag: null, zweck: "" };
      await zahlungen.vorlageSpeichern(actor, zahlungen.vorlageSchema.parse(vorlage));
      const [gespeichert] = await zahlungen.listVorlagen();
      await zahlungen.vorlageSpeichern(actor, zahlungen.vorlageSchema.parse({ ...vorlage, id: gespeichert!.id, iban: NEUE_IBAN }));
      await frei({ iban: NEUE_IBAN });
      expect(await hinweise()).toEqual([expect.stringContaining("in der Vorlage „Miete“, davor eine andere")]);
    });

    it("wenn der Name eines Kontakts frei getippt ist, die IBAN aber nicht seine", async () => {
      await lieferant("Büro GmbH");
      await frei({ empfaenger: "BÜRO GmbH", iban: NEUE_IBAN });
      expect(await hinweise()).toEqual([expect.stringContaining("Im Kontakt Büro GmbH steht eine andere IBAN")]);
      // Zeichen, die man nicht sieht, schalten den Hinweis nicht aus
      for (const empfaenger of ["Bü\u200bro GmbH", "Büro\u00ad GmbH", "\u202eBüro Gm\u2060bH", "Bu\u200d\u0308ro GmbH"])
        expect((await zahlungen.zahlungszielPruefen({ iban: NEUE_IBAN, contactId: null, empfaenger })).hinweise, empfaenger).toHaveLength(1);
      expect((await zahlungen.zahlungszielPruefen({ iban: NEUE_IBAN, contactId: null, empfaenger: "Büro GmbH" })).hinweise).toHaveLength(1);
      expect((await zahlungen.zahlungszielPruefen({ iban: LIEFERANT_IBAN, contactId: null, empfaenger: "Büro GmbH" })).hinweise).toEqual([]);
    });
  });
});
