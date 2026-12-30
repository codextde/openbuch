import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { HEUTE, ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* Bareinnahme ohne Rechnung mit der Steuer des Ziellands: Kasse, Erklärung, Voranmeldung und Auswertungen */
describe.skipIf(!testDatabaseUrl)("Bareinnahme mit Steuer des Ziellands (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let oss: typeof import("./index.ts");
  let umsatzsteuer: typeof import("../umsatzsteuer/index.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;
  const actor = "oss";
  const Q3 = { jahr: 2026, quartal: 3 };
  const NL = { land: "NL", leistungstag: "2026-09-30" };
  const verkauf = (steuer: object = {}) =>
    bank.createCashIncome(
      actor,
      { date: "2026-10-02", amount: 12_100, text: "Messe Utrecht", steuer: { behandlung: "oss_ware", steuersatz: 2100, oss: NL, ...steuer } } as never,
      HEUTE,
    );
  const kz45 = async (month: number) => (await umsatzsteuer.computeVatFigures({ year: 2026, month })).kz45;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    oss = await import("./index.ts");
    umsatzsteuer = await import("../umsatzsteuer/index.ts");
    aufbau = await ossAufbau(sql);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await aufbau.firma();
    await oss.speichereOssWechsel(actor, { ab: "2026-07-01", verfahren: "zielland", grund: "schwelle" });
  });

  it("bucht Erlös und Steuer des Ziellands und steht im Quartal der Leistung, nicht der Zahlung", async () => {
    await verkauf();
    expect(await sql`select account, debit::int as debit, credit::int as credit, tax_code from journal_lines order by account`).toMatchObject([
      { account: "1000", debit: 12_100 },
      { account: "1767", credit: 2_100, tax_code: "OSS" },
      { account: "8320", credit: 10_000, tax_code: "OSS" },
    ]);
    const meldung = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(meldung.zeilen).toMatchObject([{ land: "NL", satz: 2_100, netto: 10_000, steuer: 2_100 }]);
    expect(meldung.belege).toMatchObject([{ art: "bareinnahme", tag: "2026-09-30" }]);
    const zahlen = await umsatzsteuer.computeVatFigures({ year: 2026, month: 43 });
    expect(zahlen).toMatchObject({ kz45: 10_000, kz81: 0, revenue: [{ type: "kasse", treatment: "oss_ware", base: 10_000, tax: 2_100 }] });
    expect(await kz45(44)).toBe(0);
    expect((await bank.cashBook(2026)).entries).toMatchObject([{ taxTreatment: "oss_ware", taxRate: 2_100, oss: NL }]);
    expect(await bank.cashBookCsv(2026)).toContain("Erlöse Niederlande 21 %");
  });

  it("Journal, Voranmeldung, EÜR und Gesamtumsatz stimmen überein, auch mit einer Zahlung vom Marktplatz und einem Storno", async () => {
    const zeile = await verkauf();
    const [umsatz] = await aufbau.umsaetze({ datum: "02.10.26", betrag: "121,00", zweck: "Bestellung 4711" });
    await aufbau.buche(umsatz!, 12_100, { oss: NL });
    const { abgleichJahr, vatAbgleich } = await import("../auswertungen/abgleich.ts");
    const { gesamtumsatzForYear } = await import("../auswertungen/gesamtumsatz.ts");
    const { datevZusaetze } = await import("../auswertungen/datev-zusatzangaben.ts");
    const abweichend = async () =>
      [...(await abgleichJahr(2026, HEUTE)).zeilen, ...(await vatAbgleich({ year: 2026, month: 43 })).zeilen].filter((z) => z.journal !== z.quelle);
    expect(await abweichend()).toEqual([]);
    expect((await gesamtumsatzForYear(2026)).items.map(({ decision, net }) => [decision, net])).toEqual([
      ["excluded", 10_000],
      ["excluded", 10_000],
    ]);
    const zusaetze = await datevZusaetze([{ sourceType: "kasse", sourceId: zeile.id }] as never, { leistungsdatum: true, ustId: false, belege: false });
    expect(zusaetze.get(zeile.id)).toEqual({ leistungsdatum: "2026-09-30", euLand: "NL", euSatz: 2_100 });
    await bank.storniereKassenzeile(actor, { id: zeile.id, grund: "", am: "heute" }, HEUTE);
    expect(await abweichend()).toEqual([]);
  });

  it("lehnt fehlendes Land, fremden Satz und Leistungen vor dem Wechsel ab", async () => {
    await expect(verkauf({ oss: null })).rejects.toThrow("Wähle das Land");
    await expect(verkauf({ steuersatz: 2000 })).rejects.toThrow("20 % gab es in Niederlande");
    await expect(verkauf({ oss: { land: "NL", leistungstag: "2026-06-30" } })).rejects.toThrow("trag den Wechsel");
    await expect(verkauf({ oss: { land: "NL", leistungstag: "2027-04-01" } })).rejects.toThrow("zu weit nach der Zahlung");
  });

  it("Storno und Ändern: die alte Zeile fällt aus der Erklärung, die neue steht darin", async () => {
    const zeile = await verkauf();
    const neu = { art: "einnahme", date: "2026-10-02", amount: 24_200, text: "Messe Utrecht" } as const;
    await bank.aendereKassenzeile(
      actor,
      { storno: { id: zeile.id, grund: "Betrag falsch", am: "ursprung" }, neu: { ...neu, steuer: { behandlung: "oss_ware", steuersatz: 2100, oss: NL } } },
      HEUTE,
    );
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toMatchObject([{ land: "NL", netto: 20_000, steuer: 4_200 }]);
    // Die Gegenzeile zählt an ihrem Tag, wie bei der Bank
    expect([await kz45(43), await kz45(44)]).toEqual([30_000, -10_000]);
    const [letzte] = (await bank.cashBook(2026)).entries.slice(-1);
    await bank.storniereKassenzeile(actor, { id: letzte!.id, grund: "", am: "heute" }, HEUTE);
    expect(await oss.ossMeldung(Q3, HEUTE)).toBeNull();
  });
});
