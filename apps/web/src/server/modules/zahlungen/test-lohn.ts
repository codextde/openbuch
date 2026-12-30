import { leeren, setupTestDb } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/index.ts";
import { auswahlAus } from "./test-auswahl.ts";

/* Umgebung für Tests, was von welchem Lohn noch zu zahlen ist: eine Firma, ein Konto und jeder Weg, einen Lohn zu zahlen */

export const ACTOR = "test-user";
export const HEUTE = "2026-06-30";
export const LENA: EmployeeInput = {
  ...{ vorname: "Lena", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1990-04-12" },
  ...{ steuerId: "47291830467", steuerklasse: 1, art: "beschaeftigt", monatsgehalt: 3500_00, krankenkasse: "Techniker Krankenkasse" },
  ...{ krankenkasseBetriebsnummer: "15027365", zusatzbeitrag: 290, kinderlosenzuschlag: true, u1Satz: 160, u2Satz: 44 },
  ...{ eintritt: "2026-01-01", iban: "DE02120300000000202051" },
};
export const JENS: EmployeeInput = { ...LENA, vorname: "Jens", steuerId: "57549285017", iban: "DE75512108001245126199" };
const now = new Date(`${HEUTE}T08:00:00Z`);

export interface Bezug {
  lohnart: string;
  betrag: number;
}
interface Umsatz {
  tag?: string;
  /** Konto der Gegenseite; null: Die Bank nennt keines */
  iban?: string | null;
  zweck?: string;
}

export type Lohnumgebung = Awaited<ReturnType<typeof lohnumgebung>>;

export async function lohnumgebung() {
  const sql = await setupTestDb();
  const lohn = await import("../lohn/index.ts");
  const bank = await import("../bank/index.ts");
  const zahlungen = await import("./index.ts");
  const { today } = await import("../../today.ts");
  const konto = async (): Promise<string> => (await sql`select id from bank_accounts`)[0]!.id;

  const abrechnung = async (month: number, vorname = "Lena") => {
    const [p] = await sql`select p.*, p.auszahlung::int as auszahlung from payslips p join employees e on e.id = p.employee_id
      where p.year = 2026 and p.month = ${month} and e.vorname = ${vorname} and not exists (select from payslip_cancellations c where c.payslip_id = p.id)
      order by p.locked_at desc nulls last`;
    return p!;
  };
  const liste = (tag = HEUTE) => zahlungen.vorbereiteteZahlungen(new Date(`${tag}T08:00:00Z`));
  const letzteDatei = async (payslipId: string) => {
    const [zeile] = await sql`select i.end_to_end_id as ref, i.amount::int as betrag from sepa_payslip_items i join sepa_transfers t on t.id = i.transfer_id
      where i.payslip_id = ${payslipId} order by t.created_at desc limit 1`;
    return zeile as { ref: string; betrag: number };
  };
  /** Umsatz auf dem Konto; ein Betrag über 0 ist abgebucht */
  const umsatz = async (betrag: number, { tag = today(), iban = LENA.iban!, zweck = "Lohn" }: Umsatz = {}): Promise<string> =>
    (
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
        values (${await konto()}, (select id from bank_imports), ${tag}, ${-betrag}, '', ${iban}, ${zweck}, ${crypto.randomUUID()}) returning id`
    )[0]!.id;
  const zuordnen = async (transactionId: string) => {
    const [x] = await sql`select amount::int as amount from bank_transactions where id = ${transactionId}`;
    await bank.allocate(ACTOR, { kind: "lohn", transactionId, amount: x!.amount });
  };

  return {
    ...{ sql, lohn, bank, zahlungen, konto, abrechnung, liste, letzteDatei, umsatz, zuordnen },
    zuruecksetzen: async () => {
      await leeren(
        sql,
      )`truncate openbuch_lohn_korrekturen, openbuch_lohnangaben, openbuch_zahlung_erledigt, openbuch_ueberweisungen, openbuch_lohn_barzahlungen,
        openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, sepa_payslip_items, sepa_transfer_items, sepa_transfers, bank_neutralizations, allocations,
        bank_transactions, bank_imports, cash_entries, bank_accounts, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries,
        company cascade`;
      await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
        values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'ist', 'einzelunternehmen')`;
      await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000')`;
      await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${await konto()}, 'umsaetze.csv', 'x', 'csv', 0, 0)`;
    },
    /** Rechnet und schreibt den Monat für alle fest */
    festerMonat: async (month: number) => {
      await lohn.abrechnen(ACTOR, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-28` });
      for (const { id } of await sql`select id from payslips where locked_at is null`) await lohn.festschreiben(ACTOR, { id, gegengeprueft: true }, HEUTE);
      return abrechnung(month);
    },
    /** Korrigiert die Auszahlung um den Betrag */
    korrigieren: async (month: number, mehr: number, verrechnung: "naechster_lohn" | "getrennt", altBezahlt?: boolean, vorname?: string) => {
      const { id } = await abrechnung(month, vorname);
      const bezug: Bezug = { lohnart: mehr > 0 ? "auslagen" : "nettoabzug", betrag: Math.abs(mehr) };
      return lohn.korrigieren(ACTOR, { id, neu: [bezug], grund: "Test", verrechnung, gegengeprueft: true, altBezahlt }, HEUTE);
    },
    /** Je Monat, was die Seite Lohn für Lena anbietet, geprüft gegen die Liste der Überweisungen in diesem Monat */
    offen: async (...monate: number[]) => {
      const betraege: number[] = [];
      for (const m of monate) {
        const zeile = (await bank.lohnZahlungen(2026, m)).abrechnungen.find((a) => a.name.startsWith("Lena"));
        const betrag = zeile && !zeile.erledigt && !zeile.wiederholung && !zeile.bar ? zeile.amount : 0;
        const posten = (await liste(`2026-${String(m).padStart(2, "0")}-28`)).find((z) => z.key === `lohn:${zeile?.payslipId}`);
        if ((posten?.betrag ?? 0) !== betrag) throw new Error(`Liste: ${posten?.betrag}, Seite Lohn: ${betrag}`);
        if (posten?.problem) throw new Error(posten.problem);
        betraege.push(betrag);
      }
      return betraege;
    },
    /** Datei aus der Liste der Überweisungen */
    datei: async (month: number, { vorname = "Lena", trotzdem = false } = {}) => {
      const { id } = await abrechnung(month, vorname);
      const auswahl = { items: auswahlAus(await liste(), [`lohn:${id}`]), bankAccountId: await konto(), executionDate: HEUTE, trotzdem };
      await zahlungen.ueberweisungsdateiErzeugen(ACTOR, zahlungen.auswahlSchema.parse(auswahl), now);
      return letzteDatei(id);
    },
    /** Datei von der Seite Lohn */
    lohndatei: async (month: number, { vorname = "Lena", trotzdem = false } = {}) => {
      const { id } = await abrechnung(month, vorname);
      const iban = (vorname === "Lena" ? LENA : JENS).iban!;
      await zahlungen.lohndateiErzeugen(ACTOR, { abrechnungen: [{ payslipId: id, iban }], bankAccountId: await konto(), executionDate: HEUTE, trotzdem }, now);
      return letzteDatei(id);
    },
    bar: async (month: number, { vorname = "Lena", trotzdem = false } = {}) => {
      if ((await sql`select 1 from cash_entries`).length === 0) await bank.eroeffneKasse(ACTOR, { date: "2026-01-02", amount: 100_000_00 }, HEUTE);
      const { cashEntryId } = await zahlungen.lohnBarAuszahlen(ACTOR, { payslipId: (await abrechnung(month, vorname)).id, date: HEUTE, trotzdem }, HEUTE);
      return -Number((await sql`select amount from cash_entries where id = ${cashEntryId}`)[0]!.amount);
    },
    /** „Als überwiesen vermerken“ für alles oder einen Teil */
    vermerken: async (month: number, teil?: number) => {
      const key = `lohn:${(await abrechnung(month)).id}`;
      const { betrag } = (await liste()).find((z) => z.key === key)!;
      await zahlungen.alsUeberwiesenVermerken(ACTOR, { key, betrag, teil }, now);
      return teil ?? betrag;
    },
    /** Umsatz ohne Referenz, dem Lohn zugeordnet */
    abgebucht: async (betrag: number, tag?: string, iban?: string | null) =>
      zuordnen(await umsatz(betrag, { ...(tag && { tag }), ...(iban !== undefined && { iban }) })),
    /** Verrechnet eine Abbuchung mit der Rückgabe */
    verrechnen: (transactionId: string, counterTransactionId: string) =>
      bank.neutralizeTransactions(ACTOR, { transactionId, counterTransactionId, note: "Zurückgekommen" }),
    /** Saldo der Verbindlichkeiten aus Lohn und Gehalt (SKR03 1740): was laut Buchhaltung noch zu zahlen ist */
    saldo: async () => Number((await sql`select coalesce(sum(credit - debit), 0) as s from journal_lines where account = '1740'`)[0]!.s),
    korrektur: async (id: string) => (await lohn.korrekturen()).find((k) => k.id === id)!,
  };
}
