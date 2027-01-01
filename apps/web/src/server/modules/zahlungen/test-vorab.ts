import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { leeren, setupTestDb } from "../../test-db.ts";
import { today } from "../../today.ts";
import type { updateDocument } from "../belege/index.ts";
import { auswahlAus } from "./test-auswahl.ts";

/* Belege, die bezahlt werden, bevor sie gebucht sind. Alle Daten sind erfunden */

const KONTO_IBAN = "DE89370400440532013000";
export const LIEFERANT_IBAN = "DE02120300000000202051";
export const ANDERE_IBAN = "DE75512108001245126199";
export const actor = "test-user";
export const now = new Date("2026-09-16T08:00:00Z");

const module = async () => ({
  zahlungen: await import("./index.ts"),
  bank: await import("../bank/index.ts"),
  contacts: await import("../stammdaten/index.ts"),
  documents: await import("../belege/index.ts"),
});

/** `mitKontierung` aus den Tests der Belege; ein anderes Modul darf sie nur in einer Testdatei laden */
type Kontierung = (beleg: never) => Parameters<typeof updateDocument>[2];

/** Leere Firma mit einem Girokonto vor jedem Test, dazu die Schritte vom Beleg bis zur Abbuchung */
export function vorabUmgebung(mitKontierung: Kontierung) {
  let sql: postgres.Sql; // let: erst in beforeAll verbunden
  let m: Awaited<ReturnType<typeof module>>; // let: erst nach dem Verbinden zu laden
  let kontoId = ""; // let: je Test ein neues Konto
  let zaehler = 0; // let: jede Datei braucht andere Bytes

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await module();
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_zahlung_verschieden, openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, openbuch_beleg_zahlungsangaben,
      openbuch_bank_regeln, openbuch_posten, document_iban_decisions, sepa_transfer_items, sepa_transfers, write_offs, allocations, bank_transactions,
      bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Müller Design', 'Musterstraße 1', '93047', 'Regensburg', 'a@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    kontoId = (await m.bank.createAccount(actor, { name: "Geschäftskonto", iban: KONTO_IBAN })).id;
  });

  const werte = (betrag: number, teil: object = {}) =>
    mitKontierung({
      ...{ supplierName: "Büro GmbH", supplierUstId: "", supplierContactId: null as string | null, invoiceNumber: "R-77", documentDate: "2026-09-10" },
      ...{ dueDate: "2026-09-24", category: "buero", payment: "bank" as const, note: "", currency: "EUR", exchangeRate: null },
      amounts: [{ taxRate: 1900, net: betrag - Math.round((betrag * 19) / 119), tax: Math.round((betrag * 19) / 119) }],
      ...teil,
    } as never);

  /** Ein Foto, das niemand ausgelesen hat: kein Betrag, kein Lieferant, keine Nummer */
  async function foto() {
    const { id } = await m.documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++zaehler]), filename: `v-${zaehler}.jpg` });
    return id;
  }

  async function offenerBeleg(betrag = 11_900, teil: object = {}) {
    const id = await foto();
    await m.documents.updateDocument(actor, id, werte(betrag, teil));
    return id;
  }

  const vorab = (documentId: string, teil: object = {}) =>
    m.zahlungen.vorabSpeichern(
      actor,
      m.zahlungen.vorabSchema.parse({
        ...{ documentId, empfaenger: "Büro GmbH", iban: LIEFERANT_IBAN, betrag: 11_900, faellig: null, zweck: "R-77", skonto: null },
        ...teil,
      }),
    );

  const zeile = async (id: string) => (await m.zahlungen.vorbereiteteZahlungen(now)).find((z) => z.key === `beleg:${id}`);

  /** Eine Datei mit den Überweisungen dieser Belege, wie die Liste sie gerade zeigt */
  const ueberweisen = async (ids: string | string[], teil: object = {}) => {
    const items = auswahlAus(
      await m.zahlungen.vorbereiteteZahlungen(now),
      [ids].flat().map((id) => `beleg:${id}`),
    );
    return m.zahlungen.ueberweisungsdateiErzeugen(
      actor,
      m.zahlungen.auswahlSchema.parse({ bankAccountId: kontoId, executionDate: "2026-09-16", items, ...teil }),
      now,
    );
  };

  const stand = async (id: string) => {
    const [d] = await sql`select gross from documents where id = ${id}`;
    return m.zahlungen.belegZahlstand(id, d!.gross, await m.bank.openAmount(id));
  };

  /**
   * Die Abbuchung mit der Referenz der Überweisung, wie sie der Kontoauszug heute bringt (die Datei entsteht auch heute); `teil`
   * überschreibt, was die Bank meldet. Ohne Überweisung aus OpenBuch, etwa mit dem GiroCode bezahlt, nennt sie keine Referenz
   */
  async function abbuchung(
    documentId: string | null,
    teil: { referenz?: string | null; tag?: string; betrag?: number; iban?: string | null; zweck?: string; name?: string; glaeubiger?: string } = {},
  ) {
    const [item] = documentId ? await sql`select end_to_end_id, amount from sepa_transfer_items where document_id = ${documentId}` : [];
    const [imp] = await sql`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${kontoId}, 'auszug.csv', 'csv', ${`h-${++zaehler}`}, 1, 0) returning id`;
    const { referenz = item?.end_to_end_id ?? null, tag = today(), betrag = item?.amount ?? 11_900, iban = LIEFERANT_IBAN } = teil;
    const { zweck = "R-77", name = "Büro GmbH" } = teil;
    const [tx] =
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, end_to_end_id, dedup_hash)
      values (${kontoId}, ${imp!.id}, ${tag}, ${-betrag}, ${name}, ${iban}, ${zweck}, ${referenz}, ${`f-${zaehler}`}) returning id`;
    if (teil.glaeubiger) await sql`insert into openbuch_umsatz_glaeubiger (transaction_id, glaeubiger_id) values (${tx!.id}, ${teil.glaeubiger})`;
    return tx!.id as string;
  }

  return {
    ...{ werte, foto, offenerBeleg, vorab, zeile, ueberweisen, stand, abbuchung },
    get sql() {
      return sql;
    },
    get m() {
      return m;
    },
    get kontoId() {
      return kontoId;
    },
  };
}
