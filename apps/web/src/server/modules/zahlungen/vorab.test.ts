import { formatEuro } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { auswahlAus } from "./test-auswahl.ts";

const KONTO_IBAN = "DE89370400440532013000";
const LIEFERANT_IBAN = "DE02120300000000202051";
const ANDERE_IBAN = "DE75512108001245126199";
const actor = "test-user";
const now = new Date("2026-09-16T08:00:00Z");

describe.skipIf(!testDatabaseUrl)("Belege vor dem Buchen überweisen (Postgres)", () => {
  let zahlungen: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let ablegen: typeof import("../belege/ablegen.ts");
  let sql: postgres.Sql;
  let konto: { id: string };
  let zaehler = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    zahlungen = await import("./index.ts");
    bank = await import("../bank/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
    ablegen = await import("../belege/ablegen.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, openbuch_beleg_zahlungsangaben,
      document_iban_decisions, sepa_transfer_items, sepa_transfers, write_offs, allocations, bank_transactions,
      bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Müller Design', 'Musterstraße 1', '93047', 'Regensburg', 'a@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    konto = await bank.createAccount(actor, { name: "Geschäftskonto", iban: KONTO_IBAN });
  });

  const werte = (betrag: number, teil: object = {}) =>
    mitKontierung({
      ...{ supplierName: "Büro GmbH", supplierUstId: "", supplierContactId: null as string | null, invoiceNumber: "R-77", documentDate: "2026-09-10" },
      ...{ dueDate: "2026-09-24", category: "buero", payment: "bank" as const, note: "", currency: "EUR", exchangeRate: null },
      amounts: [{ taxRate: 1900, net: betrag - Math.round((betrag * 19) / 119), tax: Math.round((betrag * 19) / 119) }],
      ...teil,
    });

  async function offenerBeleg(betrag = 11_900, teil: object = {}) {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++zaehler]), filename: `v-${zaehler}.jpg` });
    await documents.updateDocument(actor, id, werte(betrag, teil));
    return id;
  }

  const vorab = (documentId: string, teil: object = {}) =>
    zahlungen.vorabSpeichern(
      actor,
      zahlungen.vorabSchema.parse({
        documentId,
        empfaenger: "Büro GmbH",
        iban: LIEFERANT_IBAN,
        betrag: 11_900,
        faellig: null,
        zweck: "R-77",
        skonto: null,
        ...teil,
      }),
    );

  const zeile = async (id: string) => (await zahlungen.vorbereiteteZahlungen(now)).find((z) => z.key === `beleg:${id}`);
  const ueberweisen = async (id: string, teil: object = {}) => {
    const items = auswahlAus(await zahlungen.vorbereiteteZahlungen(now), [`beleg:${id}`]);
    return zahlungen.ueberweisungsdateiErzeugen(
      actor,
      zahlungen.auswahlSchema.parse({ bankAccountId: konto.id, executionDate: "2026-09-16", items, ...teil }),
      now,
    );
  };
  const stand = async (id: string) => {
    const [d] = await sql`select gross from documents where id = ${id}`;
    return zahlungen.belegZahlstand(id, d!.gross, await bank.openAmount(id));
  };

  /** Die Abbuchung mit der Referenz der Überweisung, wie sie der Kontoauszug bringt */
  async function abbuchung(documentId: string) {
    const [item] = await sql`select end_to_end_id, amount from sepa_transfer_items where document_id = ${documentId}`;
    const [imp] = await sql`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${konto.id}, 'auszug.csv', 'csv', ${`h-${++zaehler}`}, 1, 0) returning id`;
    const [tx] =
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, end_to_end_id, dedup_hash)
      values (${konto.id}, ${imp!.id}, '2026-09-16', ${-item!.amount}, 'Büro GmbH', ${LIEFERANT_IBAN}, 'R-77', ${item!.end_to_end_id}, ${`f-${zaehler}`}) returning id`;
    return tx!.id as string;
  }

  it("steht ungebucht nicht von selbst in der Liste, erst mit einer vorbereiteten Überweisung", async () => {
    const id = await offenerBeleg();
    expect(await zeile(id)).toBeUndefined();
    expect(await zahlungen.vorabStand("inhaber", id)).toEqual({ vorbereitet: null });
    await vorab(id);
    expect(await zeile(id)).toMatchObject({
      betrag: 11_900,
      empfaenger: "Büro GmbH",
      iban: LIEFERANT_IBAN,
      problem: null,
      beleg: { gebucht: false, offen: 11_900 },
    });
    expect(await zahlungen.vorabStand("inhaber", id)).toEqual({ vorbereitet: 11_900 });
    expect(await zahlungen.vorabStand("steuerberatung", id)).toBeNull();
  });

  it("nach dem Buchen gilt die Überweisung als unterwegs, und die Zahlung ordnet sich von selbst zu", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ueberweisen(id);
    expect(await zeile(id)).toBeUndefined();
    await abbuchung(id);
    await documents.bookDocument(actor, id);
    expect(await zeile(id)).toMatchObject({ beleg: { unterwegs: 11_900 }, rueckfragen: ["Der offene Betrag ist schon unterwegs"] });
    await expect(ueberweisen(id)).rejects.toThrow("schon unterwegs");
    await bank.vorabZahlungZuordnen(id);
    expect(await bank.openAmount(id)).toBe(0);
    expect(await zeile(id)).toBeUndefined();
    // Ein zweiter Lauf findet nichts mehr
    await bank.vorabZahlungZuordnen(id);
    expect(await sql`select id from allocations`).toHaveLength(1);
  });

  it("eine Zahlung über einen anderen Betrag bleibt ein Vorschlag, der Unterschied steht am Beleg", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ueberweisen(id);
    await documents.updateDocument(actor, id, werte(9_900));
    await documents.bookDocument(actor, id);
    expect(await stand(id)).toMatchObject({ gesamt: 9_900, unterwegs: 9_900, rest: 0, zuViel: 2_000 });
    await abbuchung(id);
    await bank.vorabZahlungZuordnen(id);
    expect(await sql`select id from allocations`).toHaveLength(0);

    const mehr = await offenerBeleg(11_900, { invoiceNumber: "R-78" });
    await vorab(mehr, { zweck: "R-78" });
    await ueberweisen(mehr);
    await documents.updateDocument(actor, mehr, werte(13_000, { invoiceNumber: "R-78" }));
    await documents.bookDocument(actor, mehr);
    expect(await stand(mehr)).toMatchObject({ unterwegs: 11_900, rest: 1_100, zuViel: 0 });
  });

  it("ändert sich der Beleg nach dem Vorbereiten, fragt die Liste nach", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await documents.updateDocument(actor, id, werte(13_000));
    const text = `Beim Vorbereiten lautete der Beleg auf ${formatEuro(11_900)}, jetzt auf ${formatEuro(13_000)}`;
    expect(await zeile(id)).toMatchObject({ betrag: 11_900, rueckfragen: [text] });
    await expect(ueberweisen(id)).rejects.toThrow(text);
    await ueberweisen(id, { trotzdem: true });
    expect(await sql`select amount from sepa_transfer_items`).toEqual([{ amount: 11_900 }]);
  });

  it("zwei gleichzeitige Klicks erzeugen eine Überweisung", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    const beide = await Promise.allSettled([ueberweisen(id), ueberweisen(id)]);
    expect(beide.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await sql`select id from sepa_transfer_items`).toHaveLength(1);
  });

  it("kennt der Kontakt eine andere IBAN, geht nichts hinaus, bis jemand entscheidet", async () => {
    const kontakt = await contacts.createContact(actor, {
      ...{ kundennummer: "", name: "Büro GmbH", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", iban: ANDERE_IBAN, leitwegId: "" },
      ...{ defaultFormat: null, isCustomer: false, isSupplier: true },
    });
    const id = await offenerBeleg(11_900, { supplierContactId: kontakt.id });
    expect(await zahlungen.vorabFormular(id)).toMatchObject({
      iban: ANDERE_IBAN,
      ibanHerkunft: "kontakt",
      betrag: 11_900,
      faellig: "2026-09-24",
      zweck: "R-77",
    });
    await vorab(id);
    expect((await zeile(id))?.problem).toContain("andere IBAN als der Kontakt");
    await vorab(id, { iban: ANDERE_IBAN });
    expect(await zeile(id)).toMatchObject({ iban: ANDERE_IBAN, problem: null });
  });

  it("zieht Skonto nur in der Frist ab und merkt es sich an der Überweisung", async () => {
    const id = await offenerBeleg();
    await vorab(id, { skonto: { percent: 200, days: 10 } });
    const z = (await zeile(id))!;
    await zahlungen.ueberweisungsdateiErzeugen(
      actor,
      zahlungen.auswahlSchema.parse({
        bankAccountId: konto.id,
        executionDate: "2026-09-16",
        items: [{ key: z.key, skonto: true, iban: z.iban, betrag: 11_662 }],
      }),
      now,
    );
    expect(await sql`select amount, skonto from sepa_transfer_items`).toEqual([{ amount: 11_662, skonto: 238 }]);
    await documents.bookDocument(actor, id);
    expect(await stand(id)).toMatchObject({ unterwegs: 11_662, skonto: 238, rest: 0 });
  });

  it("lehnt mehr als den Belegbetrag und einen schon gebuchten Beleg ab", async () => {
    const id = await offenerBeleg();
    await expect(vorab(id, { betrag: 12_000 })).rejects.toThrow(`Der Beleg lautet auf ${formatEuro(11_900)}`);
    await documents.bookDocument(actor, id);
    await expect(vorab(id)).rejects.toThrow("inzwischen gebucht");
  });

  it("dieselbe Rechnung ein zweites Mal hochgeladen fällt auf", async () => {
    const erste = await offenerBeleg();
    await vorab(erste);
    await ueberweisen(erste);
    const zweite = await offenerBeleg();
    await bank.setzeZahlungsangaben(actor, { documentId: zweite, abbuchung: false, iban: LIEFERANT_IBAN });
    await documents.bookDocument(actor, zweite);
    expect((await zeile(zweite))?.rueckfragen.join()).toContain("Sieht aus wie der Beleg R-77");
  });

  it("löscht mit dem Beleg nur eine vorbereitete Überweisung, einen überwiesenen Beleg nicht", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ablegen.deleteDocument(actor, id);
    expect(await sql`select id from openbuch_ueberweisungen`).toHaveLength(0);
    const bezahlt = await offenerBeleg();
    await vorab(bezahlt);
    await ueberweisen(bezahlt);
    await expect(ablegen.deleteDocument(actor, bezahlt)).rejects.toThrow("gibt es schon eine Überweisung");
  });
});
