import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { dkbCsv } from "./test-kontoauszug.ts";

/*
 * Erlöse zu 0 % für Photovoltaik (§ 12 Abs. 3 UStG) ohne Rechnung, vom Bankkonto und bar (ST-065): Konto, Kz 87, EÜR und
 * Gesamtumsatz wie bei einer Rechnung zu 0 %. Alle Daten sind erfunden.
 */

describe.skipIf(!testDatabaseUrl)("Nullsatz ohne Rechnung (Postgres)", () => {
  let bank: typeof import("./index.ts");
  let cash: typeof import("./cash-income.ts");
  let kasse: typeof import("./cash.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let gesamt: typeof import("../auswertungen/gesamtumsatz.ts");
  let sql: postgres.Sql;
  const actor = "nullsatz";
  const nullsatz = { kategorie: "nullsatz", steuersatz: 0 } as const;
  const bar = { behandlung: "regulaer", steuersatz: 0 } as const;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    cash = await import("./cash-income.ts");
    kasse = await import("./cash.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
    gesamt = await import("../auswertungen/gesamtumsatz.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", kleinunternehmer = false) {
    await leeren(
      sql,
    )`truncate allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, kleinunternehmer)
      values (1, 'Solarhof Nord', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB',
              ${kontenrahmen}, ${versteuerung}, 'einzelunternehmen', ${kleinunternehmer})`;
  }

  async function eingang(datum: string, cents: number) {
    await bank.importStatement(actor, dkbCsv([[datum, "Familie Sonnenschein", "Balkonkraftwerk", `${cents / 100},00`]]), null);
    return (await sql<{ id: string }[]>`select id from bank_transactions where amount = ${cents}`)[0]!.id;
  }

  const erloes = async (konto: string) =>
    (
      await sql<{ saldo: number }[]>`
        select coalesce(sum(credit - debit), 0)::int as saldo from journal_lines where account = ${konto} and tax_code = 'USt0'`
    )[0]!.saldo;

  it.each([
    ["SKR03", "ist", "8290"],
    ["SKR04", "soll", "4290"],
  ] as const)("%s, %s: Bank und Kasse zählen in Kz 87, ohne Steuer; aufgehoben ist es wieder null", async (kr, versteuerung, konto) => {
    await firma(kr, versteuerung);
    const transactionId = await eingang("15.10.26", 500_00);
    await bank.allocate(actor, { kind: "kategorie", transactionId, amount: 500_00, kategorie: nullsatz });
    const zeile = await cash.createCashIncome(actor, { date: "2026-10-20", amount: 300_00, text: "Zwei Module", steuer: bar }, "2026-12-31");

    expect(await erloes(konto)).toBe(800_00);
    const oktober = await figures.computeVatFigures({ year: 2026, month: 10 });
    expect([oktober.kz87, oktober.kz81, oktober.kz86, oktober.kz48, oktober.tax81]).toEqual([800_00, 0, 0, 0, 0]);
    expect(abgleich.abweichungen((await abgleich.vatAbgleich({ year: 2026, month: 10 })).zeilen)).toEqual([]);
    expect((await reports.euerForYear(2026)).einnahmen.find((l) => l.key === "einnahmenSteuerfrei")?.amount).toBe(800_00);
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
    expect((await gesamt.gesamtumsatzForYear(2026)).included).toBe(800_00);

    const [allocation] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
    await bank.reverseAllocation(actor, allocation!.id, "2026-10-21");
    await kasse.reverseCashEntry(actor, zeile.id, "2026-10-21");
    expect((await figures.computeVatFigures({ year: 2026, month: 10 })).kz87).toBe(0);
  });

  it("lehnt Zahlungen vor 2023 und Kleinunternehmer ab", async () => {
    await firma("SKR03", "ist");
    const alt = await eingang("15.10.22", 500_00);
    await expect(bank.allocate(actor, { kind: "kategorie", transactionId: alt, amount: 500_00, kategorie: nullsatz })).rejects.toThrow("01.01.2023");
    await expect(cash.createCashIncome(actor, { date: "2022-12-31", amount: 300_00, text: "Modul", steuer: bar }, "2026-12-31")).rejects.toThrow("01.01.2023");
    await firma("SKR03", "ist", true);
    const heute = today();
    const neu = await eingang(`${heute.slice(8, 10)}.${heute.slice(5, 7)}.${heute.slice(2, 4)}`, 500_00);
    await expect(bank.allocate(actor, { kind: "kategorie", transactionId: neu, amount: 500_00, kategorie: nullsatz })).rejects.toThrow("Kleinunternehmer");
  });
});
