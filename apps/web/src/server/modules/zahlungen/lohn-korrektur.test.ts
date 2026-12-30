import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";
import { today } from "../../today.ts";
import { auswahlAus } from "./test-auswahl.ts";

/*
 * Was nach einer Korrektur für welchen Monat noch zu zahlen ist (lohn/zahlstand.ts) mit Postgres: Die Seite Lohn, die Liste der
 * Überweisungen, die Datei und die Kasse nennen denselben Betrag, und die Buchhaltung geht danach auf. Jeden Weg gegen jede
 * Korrektur prüft doppelt-bezahlt.test.ts.
 */

const KONTO_IBAN = "DE89370400440532013000";
const LENA: EmployeeInput = {
  ...{ vorname: "Lena", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1990-04-12" },
  ...{ steuerId: "47291830467", steuerklasse: 1, art: "beschaeftigt", monatsgehalt: 3500_00, krankenkasse: "Techniker Krankenkasse" },
  ...{ krankenkasseBetriebsnummer: "15027365", zusatzbeitrag: 290, kinderlosenzuschlag: true, u1Satz: 160, u2Satz: 44 },
  ...{ eintritt: "2026-01-01", iban: "DE02120300000000202051" },
};
const JENS: EmployeeInput = { ...LENA, vorname: "Jens", steuerId: "57549285017", iban: "DE75512108001245126199" };
const actor = "test-user";
const heute = "2026-06-30";
const now = new Date(`${heute}T08:00:00Z`);

describe.skipIf(!testDatabaseUrl)("Zahlen nach einer Lohnkorrektur (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let bank: typeof import("../bank/index.ts");
  let zahlungen: typeof import("./index.ts");
  let sql: postgres.Sql;
  let konto: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../lohn/index.ts");
    bank = await import("../bank/index.ts");
    zahlungen = await import("./index.ts");
  }, 120_000);
  afterAll(() => sql?.end());

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_lohn_korrekturen, openbuch_lohnangaben, openbuch_zahlung_erledigt, openbuch_ueberweisungen, openbuch_lohn_barzahlungen,
      sepa_payslip_items, sepa_transfer_items, sepa_transfers, allocations, bank_transactions, bank_imports, cash_entries, bank_accounts,
      payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'ist', 'einzelunternehmen')`;
    konto = (await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', ${KONTO_IBAN}) returning id`)[0]!.id;
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${konto}, 'umsaetze.csv', 'x', 'csv', 0, 0)`;
  });

  const abrechnung = async (month: number, vorname = "Lena") => {
    const [p] = await sql`select p.*, p.auszahlung::int as auszahlung from payslips p join employees e on e.id = p.employee_id
      where p.year = 2026 and p.month = ${month} and e.vorname = ${vorname} and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  /** Rechnet und schreibt den Monat für alle fest */
  const festerMonat = async (month: number) => {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-28` });
    for (const { id } of await sql`select id from payslips where locked_at is null`) await lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
    return abrechnung(month);
  };
  const korrigieren = async (month: number, mehr: number, verrechnung: "naechster_lohn" | "getrennt", altBezahlt?: boolean, vorname?: string) => {
    const { id } = await abrechnung(month, vorname);
    const bezug = { lohnart: mehr > 0 ? "auslagen" : "nettoabzug", betrag: Math.abs(mehr) };
    await lohn.korrigieren(actor, { id, neu: [bezug], grund: "Test", verrechnung, gegengeprueft: true, altBezahlt }, heute);
  };
  const liste = (tag = heute) => zahlungen.vorbereiteteZahlungen(new Date(`${tag}T08:00:00Z`));
  /** Je Monat, was die Seite Lohn für Lena anbietet, geprüft gegen die Liste der Überweisungen in diesem Monat */
  const offen = async (...monate: number[]) => {
    const betraege: number[] = [];
    for (const m of monate) {
      const zeile = (await bank.lohnZahlungen(2026, m)).abrechnungen.find((a) => a.name.startsWith("Lena"));
      const betrag = zeile && !zeile.erledigt && !zeile.wiederholung && !zeile.bar ? zeile.amount : 0;
      const posten = (await liste(`2026-${String(m).padStart(2, "0")}-28`)).find((z) => z.key === `lohn:${zeile?.payslipId}`);
      expect(posten?.betrag ?? 0).toBe(betrag);
      if (posten) expect(posten.problem).toBeNull();
      betraege.push(betrag);
    }
    return betraege;
  };
  const inDatei = async (id: string) => Number((await sql`select amount from sepa_payslip_items where payslip_id = ${id}`)[0]!.amount);
  /** Datei aus der Liste der Überweisungen */
  const datei = async (month: number) => {
    const { id } = await abrechnung(month);
    const auswahl = { items: auswahlAus(await liste(), [`lohn:${id}`]), bankAccountId: konto, executionDate: heute };
    await zahlungen.ueberweisungsdateiErzeugen(actor, zahlungen.auswahlSchema.parse(auswahl), now);
    return inDatei(id);
  };
  /** Datei von der Seite Lohn */
  const lohndatei = async (month: number) => {
    const { id } = await abrechnung(month);
    await zahlungen.lohndateiErzeugen(actor, { abrechnungen: [{ payslipId: id, iban: LENA.iban! }], bankAccountId: konto, executionDate: heute }, now);
    return inDatei(id);
  };
  const bar = async (month: number, vorname?: string) => {
    if ((await sql`select 1 from cash_entries`).length === 0) await bank.eroeffneKasse(actor, { date: "2026-01-02", amount: 10_000_00 }, heute);
    const { cashEntryId } = await zahlungen.lohnBarAuszahlen(actor, { payslipId: (await abrechnung(month, vorname)).id, date: heute }, heute);
    return -Number((await sql`select amount from cash_entries where id = ${cashEntryId}`)[0]!.amount);
  };
  /** Umsatz auf dem Konto ohne Referenz, dem Lohn zugeordnet */
  const abgebucht = async (betrag: number, tag: string, iban = LENA.iban) => {
    const [x] =
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
      values (${konto}, (select id from bank_imports), ${tag}, ${-betrag}, 'Lena Beispiel', ${iban!}, 'Lohn', ${crypto.randomUUID()}) returning id`;
    await bank.allocate(actor, { kind: "lohn", transactionId: x!.id, amount: -betrag });
  };
  /** Saldo der Verbindlichkeiten aus Lohn und Gehalt (SKR03 1740): was laut Buchhaltung noch zu zahlen ist */
  const saldo = async () => Number((await sql`select coalesce(sum(credit - debit), 0) as s from journal_lines where account = '1740'`)[0]!.s);

  it("lässt einen noch nicht bezahlten Monat mit dem alten Betrag stehen, wenn der nächste Lohn den Unterschied verrechnet", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const juni = await festerMonat(6);
    const bezuege = { neu: [{ lohnart: "auslagen", betrag: 100_00 }], grund: "Auslagen", gegengeprueft: true };
    await lohn.korrigieren(actor, { id: juni.id, ...bezuege, verrechnung: "naechster_lohn" }, heute);
    expect(await offen(6)).toEqual([juni.auszahlung]);
    const juli = await festerMonat(7);
    expect(juli.auszahlung).toBe(juni.auszahlung + 100_00);
    expect(await offen(6, 7)).toEqual([juni.auszahlung, juli.auszahlung]);
    expect(await saldo()).toBe(juni.auszahlung + juli.auszahlung);
    expect(await datei(6)).toBe(juni.auszahlung);
    expect(await offen(6, 7)).toEqual([0, juli.auszahlung]);
  });

  it("fragt bei einem getrennten Ausgleich, ob der alte Betrag bezahlt ist, und zahlt danach alles oder nur den Unterschied", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const mai = await festerMonat(5);
    const juni = await festerMonat(6);
    await expect(korrigieren(6, 100_00, "getrennt")).rejects.toThrow("Sag dazu, ob der alte Betrag schon bezahlt ist.");
    await korrigieren(6, 100_00, "getrennt", false);
    await korrigieren(5, 100_00, "getrennt", true);
    expect(await offen(5, 6)).toEqual([100_00, juni.auszahlung + 100_00]);
    // Derselbe Vermerk wie unter „Überweisungen“, dort nimmt ihn die Person zurück
    await zahlungen.erledigtZuruecknehmen(actor, `lohn:${mai.id}`);
    expect(await offen(5)).toEqual([mai.auszahlung + 100_00]);
  });

  it("zählt mehrere getrennte Korrekturen zusammen und zahlt jeden Unterschied einmal, auch aus der Kasse und für einen älteren Monat", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const maerz = await festerMonat(3);
    await festerMonat(4);
    expect(await lohndatei(3)).toBe(maerz.auszahlung);
    // Die Datei trägt den Tag der Datenbank, vor ihm bucht die Bank sie nicht
    await abgebucht(maerz.auszahlung, today());
    await korrigieren(3, 100_00, "getrennt");
    await korrigieren(3, 50_00, "getrennt", false);
    expect(await offen(3)).toEqual([150_00]);
    expect(await saldo()).toBe(150_00 + (await abrechnung(4)).auszahlung);
    expect(await datei(3)).toBe(150_00);
    expect(await offen(3)).toEqual([0]);

    await korrigieren(3, 25_00, "getrennt");
    expect(await bar(3)).toBe(25_00);
    expect(await offen(3)).toEqual([0]);
    await expect(bar(3)).rejects.toThrow();
  });

  it("bietet nach einer Korrektur mit derselben Auszahlung nichts noch einmal an", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const juni = await festerMonat(6);
    expect(await bar(6)).toBe(juni.auszahlung);
    const neu = [
      { lohnart: "erholungsbeihilfe", betrag: 40_00 },
      { lohnart: "nettoabzug", betrag: 40_00 },
    ];
    await lohn.korrigieren(actor, { id: juni.id, neu, grund: "Vergessen", verrechnung: "getrennt", gegengeprueft: true }, heute);
    expect((await abrechnung(6)).auszahlung).toBe(juni.auszahlung);
    expect(await offen(6)).toEqual([0]);
    await expect(bar(6)).rejects.toThrow();
  });

  it("zahlt anderen ihren Lohn, auch wenn jemand zu viel bekommen hat", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const mai = await festerMonat(5);
    await abgebucht(mai.auszahlung, "2026-05-28");
    await korrigieren(5, -200_00, "getrennt");
    expect(await offen(5)).toEqual([0]);
    await lohn.saveEmployee(actor, null, JENS);
    await festerMonat(6);
    const jens = await abrechnung(6, "Jens");
    expect(await saldo()).toBe(2 * jens.auszahlung - 200_00);
    expect(await bar(6)).toBe(jens.auszahlung);
    expect(await bar(6, "Jens")).toBe(jens.auszahlung);
    // Lena überweist zurück
    await abgebucht(-200_00, "2026-06-30");
    expect(await saldo()).toBe(0);
  });

  it("zahlt einen verrechneten Unterschied nach einem einfachen Storno nicht noch einmal", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const mai = await festerMonat(5);
    expect(await datei(5)).toBe(mai.auszahlung);
    await korrigieren(5, 100_00, "naechster_lohn");
    const juni = await festerMonat(6);
    expect(juni.auszahlung).toBe(mai.auszahlung + 100_00);
    await korrigieren(5, 50_00, "naechster_lohn");
    expect(await offen(5, 6)).toEqual([0, juni.auszahlung]);

    // Die 100 € stehen fest im Juni, die 50 € noch nirgends: Sie kommen mit der neuen Abrechnung für Mai
    await lohn.stornieren(actor, { id: (await abrechnung(5)).id, grund: "Falsch" }, heute);
    await lohn.festschreiben(actor, { id: (await abrechnung(5)).id, gegengeprueft: true }, heute);
    expect((await abrechnung(5)).auszahlung).toBe(mai.auszahlung + 150_00);
    expect(await offen(5, 6)).toEqual([50_00, juni.auszahlung]);
    const juli = await festerMonat(7);
    expect(juli.auszahlung).toBe(mai.auszahlung);
  });

  it("verrechnet nach einem einfachen Storno nichts, was schon in der neuen Abrechnung steht", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const mai = await festerMonat(5);
    expect(await datei(5)).toBe(mai.auszahlung);
    await korrigieren(5, 100_00, "naechster_lohn");
    await korrigieren(5, 50_00, "naechster_lohn");
    await lohn.stornieren(actor, { id: (await abrechnung(5)).id, grund: "Falsch" }, heute);
    await lohn.festschreiben(actor, { id: (await abrechnung(5)).id, gegengeprueft: true }, heute);
    const juni = await festerMonat(6);
    expect(juni.auszahlung).toBe(mai.auszahlung);
    expect(await offen(5, 6)).toEqual([150_00, juni.auszahlung]);
  });
});
