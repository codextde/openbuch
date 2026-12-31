import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KONTEN_OHNE_BANK } from "../../db/openbuch/konten-ohne-geld.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { auswahlAus } from "./test-auswahl.ts";

const KONTO_IBAN = "DE89370400440532013000";
const RUECKLAGE_IBAN = "DE75512108001245126199";
const LIEFERANT_IBAN = "DE02120300000000202051";
const NEUE_IBAN = "AT611904300234573201";
const CH_IBAN = "CH9300762011623852957";
const actor = "test-user";
// Mittwoch
const now = new Date("2026-09-16T08:00:00Z");

describe.skipIf(!testDatabaseUrl)("Überweisungen vorbereiten (Postgres)", () => {
  let zahlungen: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let sql: postgres.Sql;
  let konto: { id: string };
  let ruecklage: { id: string };
  let zaehler = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    zahlungen = await import("./index.ts");
    bank = await import("../bank/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, openbuch_ueberweisungsvorlagen,
      openbuch_iban_sperren, openbuch_zahlungskonten, document_iban_decisions, sepa_transfer_items, sepa_transfers, write_offs, allocations, bank_transactions,
      bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Müller & Söhne Design', 'Musterstraße 1', '93047', 'Regensburg', 'a@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    konto = await bank.createAccount(actor, { name: "Geschäftskonto", iban: KONTO_IBAN });
    ruecklage = await bank.createAccount(actor, { name: "Rücklage", iban: RUECKLAGE_IBAN });
  });

  const lieferant = (name: string, iban: string) =>
    contacts.createContact(actor, {
      kundennummer: "",
      name,
      strasse: "",
      plz: "",
      ort: "",
      land: "DE",
      email: "",
      ustId: "",
      iban,
      leitwegId: "",
      defaultFormat: null,
      isCustomer: false,
      isSupplier: true,
    });

  async function beleg(contactId: string, nummer: string, dueDate = "2026-09-24") {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++zaehler]), filename: `b-${zaehler}.jpg` });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Büro GmbH",
        supplierUstId: "",
        supplierContactId: contactId,
        invoiceNumber: nummer,
        documentDate: "2026-09-10",
        dueDate,
        category: "buero",
        payment: "bank",
        note: "",
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await documents.bookDocument(actor, id);
    return id;
  }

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

  const erzeugen = async (keys: string[], teil: object = {}) =>
    zahlungen.ueberweisungsdateiErzeugen(
      actor,
      zahlungen.auswahlSchema.parse({ bankAccountId: konto.id, executionDate: "2026-09-17", items: auswahlAus(await liste(), keys), ...teil }),
      now,
    );

  const xmlVon = async (id: string) => (await bank.sepaTransferFile(id))!.xml;
  const liste = () => zahlungen.vorbereiteteZahlungen(now);
  const erzeugt = () => zahlungen.erzeugteUeberweisungen({});

  // Der Auszug kommt nach der Datei, und die trägt den Zeitpunkt der Datenbank
  const buchungstag = new Date().toISOString().slice(0, 10);
  const umsatz = async (bankAccountId: string, amount: number, endToEndId: string) => {
    const [auszug] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
      values (${bankAccountId}, 'umsaetze.csv', ${`s${zaehler}`}, 'csv', ${buchungstag}, ${buchungstag}, 1, 0) returning id`;
    const [tx] =
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, end_to_end_id, dedup_hash)
      values (${bankAccountId}, ${auszug!.id}, ${buchungstag}, ${amount}, 'Müller & Söhne Design', 'Umbuchung', ${endToEndId}, ${`k${++zaehler}`}) returning id`;
    return tx!.id as string;
  };

  it("bietet kein Konto ohne Bank an: Privat, Verrechnungen und Bauabzugsteuer", async () => {
    for (const [i, id] of KONTEN_OHNE_BANK.entries())
      await sql`insert into bank_accounts (id, name, iban, purpose) values (${id}, ${`Ohne Bank ${i}`}, ${`OHNEIBAN${i}`}, 'privat')`;
    expect((await zahlungen.zahlungskontenListe()).map((k) => k.name)).toEqual(["Geschäftskonto", "Rücklage"]);
  });

  it("erzeugt eine freie Überweisung genau einmal, auch bei zwei Klicks zugleich", async () => {
    const id = await frei();
    expect((await liste()).map((z) => [z.key, z.titel, z.betrag, z.problem])).toEqual([[`frei:${id}`, "Vermieter", 80_000, null]]);
    const versuche = await Promise.allSettled([erzeugen([`frei:${id}`]), erzeugen([`frei:${id}`])]);
    expect(versuche.map((v) => v.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await liste()).toEqual([]);
    const [posten, ...weitere] = await erzeugt();
    expect(weitere).toEqual([]);
    expect(posten).toMatchObject({
      art: "frei",
      empfaenger: "Vermieter",
      iban: LIEFERANT_IBAN,
      betrag: 80_000,
      zweck: "Miete",
      ausfuehrung: "2026-09-17",
      stand: "erzeugt",
    });
    await expect(erzeugen([`frei:${id}`])).rejects.toThrow("nicht mehr offen");
  });

  it("lässt eine erzeugte Überweisung in der Datenbank nicht mehr ändern oder löschen", async () => {
    const id = await frei();
    await erzeugen([`frei:${id}`]);
    await expect(sql`update openbuch_ueberweisungen set betrag = 1 where id = ${id}`).rejects.toThrow("unveränderlich");
    await expect(sql`delete from openbuch_ueberweisungen where id = ${id}`).rejects.toThrow("unveränderlich");
    await expect(zahlungen.vorbereiteteLoeschen(actor, [id])).rejects.toThrow("nicht mehr vorbereitet");
  });

  it("führt jede Überweisung an ihrem Termin aus, am Wochenende den Bankarbeitstag davor", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const spaeter = await beleg(kontakt.id, "R-1", "2026-09-26"); // Samstag
    const ueberfaellig = await beleg(kontakt.id, "R-2", "2026-09-01");
    const datei = await erzeugen([`beleg:${spaeter}`, `beleg:${ueberfaellig}`], { terminJeZahlung: true });
    const xml = await xmlVon(datei.id);
    expect(xml.match(/<Dt>[^<]+/g)).toEqual(["<Dt>2026-09-16", "<Dt>2026-09-25"]);
    const [transfer] = await bank.listSepaTransfers();
    expect(transfer).toMatchObject({ executionDate: "2026-09-16", numberOfTransactions: 2, controlSum: 23_800 });
    expect((await bank.documentSepaTransfers(spaeter))[0]).toMatchObject({ executionDate: "2026-09-25" });
  });

  it("überweist einen Beleg in Teilen und warnt vor dem doppelten Betrag", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const id = await beleg(kontakt.id, "R-1");
    const key = `beleg:${id}`;
    await zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 5_000, zweck: "R-1 Rate 1", faellig: null, notiz: "" });
    expect((await liste())[0]).toMatchObject({ key, betrag: 5_000, beleg: { gesamt: 11_900, offen: 11_900, unterwegs: 0 } });
    const erste = await erzeugen([key]);
    expect(await xmlVon(erste.id)).toContain("<Ustrd>R-1 Rate 1</Ustrd>");
    // Der Rest steht von selbst da
    expect((await liste())[0]).toMatchObject({ id: null, betrag: 6_900, beleg: { offen: 11_900, unterwegs: 5_000 } });
    expect(await zahlungen.belegZahlstand(id, 11_900, 11_900)).toMatchObject({ bezahlt: 0, unterwegs: 5_000, rest: 6_900 });
    await erzeugen([key]);
    expect((await liste())[0]).toMatchObject({ betrag: 11_900, beleg: { unterwegs: 11_900 } });
    await expect(erzeugen([key])).rejects.toThrow("schon unterwegs");
    await erzeugen([key], { trotzdem: true });
    expect(await erzeugt()).toHaveLength(3);
  });

  it("zählt eine nie ausgeführte Überweisung nicht mehr als unterwegs", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const id = await beleg(kontakt.id, "R-1");
    await erzeugen([`beleg:${id}`]);
    const [posten] = await erzeugt();
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.endToEndId, vermerk: "nicht_ausgefuehrt" });
    expect((await erzeugt())[0]!.stand).toBe("nicht_ausgefuehrt");
    expect((await liste())[0]).toMatchObject({ betrag: 11_900, beleg: { unterwegs: 0 } });
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.endToEndId, vermerk: "offen" });
    expect((await liste())[0]).toMatchObject({ beleg: { unterwegs: 11_900 } });
  });

  it("erinnert an einen fälligen Beleg, bis er angewiesen ist; Rest und Nichtausgeführtes stehen wieder an", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const id = await beleg(kontakt.id, "R-9");
    const faellig = async () => (await zahlungen.faelligeZahlungen("2026-09-24")).map((z) => [z.documentId, z.open]);
    expect(await faellig()).toEqual([[id, 11_900]]);
    await zahlungen.belegzahlungSpeichern(actor, { documentId: id, betrag: 5_000, zweck: "R-9 Rate 1", faellig: null, notiz: "" });
    await erzeugen([`beleg:${id}`]);
    expect(await faellig()).toEqual([[id, 6_900]]);
    await erzeugen([`beleg:${id}`]);
    expect(await faellig()).toEqual([]);
    const rest = (await erzeugt()).find((p) => p.betrag === 6_900)!;
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: rest.endToEndId, vermerk: "nicht_ausgefuehrt" });
    expect(await faellig()).toEqual([[id, 6_900]]);
  });

  it("erinnert nicht an einen Beleg, den der Lieferant laut Beleg selbst abbucht", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const id = await beleg(kontakt.id, "R-10");
    await bank.setzeAbbuchung(actor, id, true);
    expect(await zahlungen.faelligeZahlungen("2026-09-24")).toEqual([]);
  });

  it("findet die Überweisung im Kontoauszug und schlägt eine Umbuchung über ihre Referenz als Geldtransit vor", async () => {
    const id = await zahlungen.umbuchungSpeichern(actor, {
      id: null,
      vonKontoId: konto.id,
      nachKontoId: ruecklage.id,
      betrag: 50_000,
      faellig: null,
      zweck: "",
      notiz: "",
    });
    await expect(erzeugen([`eigen:${id}`], { bankAccountId: ruecklage.id })).rejects.toThrow("vorbereitet vom Konto Geschäftskonto");
    const datei = await erzeugen([`eigen:${id}`]);
    const xml = await xmlVon(datei.id);
    expect(xml).toContain(`<IBAN>${RUECKLAGE_IBAN}</IBAN>`);
    expect(xml).toContain("<Ustrd>Umbuchung</Ustrd>");
    const [{ endToEndId } = { endToEndId: "" }] = await erzeugt();
    const abgang = await umsatz(konto.id, -50_000, endToEndId);
    expect((await erzeugt())[0]).toMatchObject({ stand: "gefunden", gebuchtAm: buchungstag, transactionId: abgang });
    await expect(zahlungen.ausfuehrungVermerken(actor, { endToEndId, vermerk: "nicht_ausgefuehrt" })).rejects.toThrow("steht im Kontoauszug");
    const allein = await bank.transactionDetail(abgang);
    expect(allein!.direct).toMatchObject({ kind: "geldtransit", counterAccountId: ruecklage.id });
    const eingang = await umsatz(ruecklage.id, 50_000, endToEndId);
    const paar = await bank.transactionDetail(eingang);
    expect(paar!.direct).toMatchObject({ kind: "geldtransit", counterAccountId: konto.id, counterpart: { id: abgang } });
  });

  it("überweist nicht an eine IBAN der Sperrliste", async () => {
    const id = await frei();
    await zahlungen.sperren(actor, { iban: LIEFERANT_IBAN, grund: "Gefälschte Rechnung" });
    expect((await liste())[0]!.problem).toBe("IBAN steht auf deiner Sperrliste (Gefälschte Rechnung)");
    await expect(erzeugen([`frei:${id}`])).rejects.toThrow("Sperrliste");
    expect(await zahlungen.zahlungszielPruefen({ iban: "DE02 1203 0000 0000 2020 51", contactId: null, empfaenger: "" })).toMatchObject({
      sperre: expect.stringContaining("Sperrliste"),
    });
    expect(await zahlungen.sperrenEinlesen(actor, `${LIEFERANT_IBAN}\n${NEUE_IBAN};Fake-Shop`)).toEqual({ neu: 1, bekannt: 1, ungueltig: 0 });
    const [sperre] = (await zahlungen.listSperren()).filter((s) => s.iban === LIEFERANT_IBAN);
    await zahlungen.entsperren(actor, sperre!.id);
    expect((await liste())[0]!.problem).toBeNull();
  });

  it("warnt, wenn der Lieferant gerade erst eine neue IBAN bekommen hat", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    await beleg(kontakt.id, "R-1");
    expect((await liste())[0]!.hinweise).toEqual([]);
    await sql`update contacts set iban = ${NEUE_IBAN}, bankverbindungen = '[]' where id = ${kontakt.id}`;
    const heute = new Date();
    const [zeile] = await zahlungen.vorbereiteteZahlungen(heute);
    expect(zeile!.hinweise[0]).toMatchObject({ ernst: true, text: expect.stringContaining("davor eine andere") });
    expect((await zahlungen.zahlungszielPruefen({ iban: NEUE_IBAN, contactId: kontakt.id, empfaenger: "Büro GmbH" })).hinweise).toEqual([
      expect.stringContaining("davor eine andere"),
    ]);
    // Nach 30 Tagen nicht mehr
    const [spaeter] = await zahlungen.vorbereiteteZahlungen(new Date(heute.getTime() + 32 * 86_400_000));
    expect(spaeter!.hinweise).toEqual([]);
  });

  it("überweist in die Schweiz mit BIC und eigener Anschrift, ohne BIC nicht", async () => {
    const ohne = await frei({ iban: CH_IBAN });
    expect((await liste())[0]!.problem).toContain("BIC des Empfängers");
    await expect(erzeugen([`frei:${ohne}`])).rejects.toThrow("BIC");
    await frei({ id: ohne, iban: CH_IBAN, bic: "POFICHBEXXX" });
    const xml = await xmlVon((await erzeugen([`frei:${ohne}`])).id);
    expect(xml).toContain("<BICFI>POFICHBEXXX</BICFI>");
    expect(xml).toContain("<TwnNm>Regensburg</TwnNm><Ctry>DE</Ctry><AdrLine>Musterstrasse 1</AdrLine>");
  });

  it("bittet die Bank je Konto um eine Summe oder einzelne Buchungen", async () => {
    expect(await xmlVon((await erzeugen([`frei:${await frei()}`])).id)).toContain("<BtchBookg>false</BtchBookg>");
    await zahlungen.sammelbuchungSetzen(actor, { id: konto.id, sammelbuchung: true });
    expect(await xmlVon((await erzeugen([`frei:${await frei({ zweck: "Nebenkosten" })}`])).id)).toContain("<BtchBookg>true</BtchBookg>");
  });

  it("merkt sich eine neue IBAN am Kontakt und warnt bei einer fremden", async () => {
    const kontakt = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    await frei({ contactId: kontakt.id, iban: NEUE_IBAN });
    expect((await liste())[0]!.hinweise).toEqual([{ text: "Im Kontakt Büro GmbH steht diese IBAN nicht", ernst: true }]);
    await frei({ contactId: kontakt.id, iban: NEUE_IBAN, imKontaktSpeichern: true });
    const ziele = await zahlungen.kontaktZahlungsziele(kontakt.id);
    // Die bisherige bleibt bevorzugt
    expect(ziele!.ziele.map((z) => z.iban)).toEqual([LIEFERANT_IBAN, NEUE_IBAN]);
  });

  it("führt Vorlagen mit eindeutigem Namen", async () => {
    const vorlage = zahlungen.vorlageSchema.parse({
      id: null,
      name: "Miete",
      empfaenger: "Vermieter",
      iban: LIEFERANT_IBAN,
      betrag: null,
      zweck: "Miete {monat}",
    });
    await zahlungen.vorlageSpeichern(actor, vorlage);
    await expect(zahlungen.vorlageSpeichern(actor, { ...vorlage, name: "miete" })).rejects.toThrow("gibt es schon");
    const [gespeichert] = await zahlungen.listVorlagen();
    await zahlungen.vorlageSpeichern(actor, { ...vorlage, id: gespeichert!.id, betrag: 80_000 });
    expect(await zahlungen.listVorlagen()).toMatchObject([{ name: "Miete", betrag: 80_000 }]);
    await zahlungen.vorlageLoeschen(actor, gespeichert!.id);
    expect(await zahlungen.listVorlagen()).toEqual([]);
  });
});
