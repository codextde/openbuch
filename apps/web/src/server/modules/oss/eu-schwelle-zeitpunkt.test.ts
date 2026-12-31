import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* Schwelle von 10.000 €: Ein Verkauf zählt mit dem Stand seines Leistungstags, eine Erstattung im Jahr des ursprünglichen Verkaufs */
describe.skipIf(!testDatabaseUrl)("EU-Schwelle nach dem Tag der Leistung (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let oss: typeof import("./index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;
  const actor = "oss";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    oss = await import("./index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    aufbau = await ossAufbau(sql);
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await aufbau.firma();
  });

  const schwelle = async (jahr: number) => (await rechnungen.euSchwellenStand(jahr)).laufend.schwelle;
  /** Zahlung zu 19 % (`netto` in Cent), am Tag `zahlung` (JJJJ-MM-TT) eingegangen und mit Land gebucht; ohne Land bleibt sie zu klären */
  async function verkauf(zahlung: string, netto: number, oss?: { land: string; leistungstag: string }) {
    const [jjjj, mm, tt] = zahlung.split("-");
    const brutto = Math.round(netto * 1.19);
    const betrag = (brutto / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 });
    const [id] = await aufbau.umsaetze({ datum: `${tt}.${mm}.${jjjj!.slice(2)}`, betrag, zweck: `Bestellung ${zahlung} ${netto}` });
    await aufbau.buche(id!, brutto, { kategorie: "erloese", steuersatz: 1900, ...(oss && { oss }) });
    const [zuordnung] = await sql`select id from allocations where transaction_id = ${id!} and reverses_id is null`;
    return zuordnung!.id as string;
  }

  it("bucht 100,00 € vom 9. Mai mit deutscher Steuer, obwohl der Verkauf vom 12. Mai die Schwelle überschreitet", async () => {
    await verkauf("2026-05-08", 900_000, { land: "FR", leistungstag: "2026-05-05" });
    await oss.speichereOssWechsel(actor, { ab: "2026-05-12", verfahren: "zielland", grund: "schwelle" });
    const [ziel] = await aufbau.umsaetze({ datum: "14.05.26", betrag: "2.420,00", zweck: "Bestellung NL" });
    await aufbau.buche(ziel!, 242_000, { kategorie: "oss_ware", steuersatz: 2100, oss: { land: "NL", leistungstag: "2026-05-12" } });
    expect(await schwelle(2026)).toBe(1_100_000);

    await verkauf("2026-05-20", 10_000, { land: "AT", leistungstag: "2026-05-09" });
    expect(await schwelle(2026)).toBe(1_110_000);
    // Mit dem Stand vom 9. Mai (9.100,00 €) führt dieser selbst darüber
    await expect(verkauf("2026-05-21", 100_000, { land: "AT", leistungstag: "2026-05-09" })).rejects.toThrow("Mit diesem Verkauf liegen deine Umsätze");
    await expect(verkauf("2026-05-22", 10_000, { land: "AT", leistungstag: "2026-05-13" })).rejects.toThrow("schon die Umsatzsteuer dort");
  });

  it("zählt eine Erstattung im Januar zum Dezemberverkauf: 2026 steht bei 11.000,00 €", async () => {
    await verkauf("2025-12-08", 1_000_000, { land: "FR", leistungstag: "2025-12-05" });
    const retoure = await verkauf("2026-01-10", -100_000);
    const setze = (werte: object) => rechnungen.setzeEuVerkaeufe(actor, { bank: [retoure], kasse: [], land: "FR", ...werte });
    await expect(setze({})).rejects.toThrow("Tag des ursprünglichen Verkaufs");
    await setze({ erstattungstag: "2025-12-05" });
    expect([await schwelle(2025), await schwelle(2026)]).toEqual([900_000, 0]);
    // Danach nur das Land berichtigt: Der Tag steht schon fest
    await setze({ land: "AT" });
    expect(await schwelle(2025)).toBe(900_000);

    await verkauf("2026-02-01", 100_000, { land: "FR", leistungstag: "2026-02-01" });
    await expect(verkauf("2026-02-10", 1_000_000, { land: "FR", leistungstag: "2026-02-10" })).rejects.toThrow("Mit diesem Verkauf liegen deine Umsätze");
    const grosser = await verkauf("2026-02-11", 1_000_000);
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [grosser], kasse: [], land: "FR" });
    expect(await rechnungen.euSchwellenStand(2026)).toMatchObject({ laufend: { schwelle: 1_100_000 }, stufe: "ueberschritten" });
  });

  it("fragt bei mehreren auf einmal nur für die Erstattungen nach dem Tag; die Verkäufe behalten ihren", async () => {
    await verkauf("2025-11-02", 1_050_000);
    const [davor] = await rechnungen.euVerkaeufeJahr(2025);
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [davor!.id], kasse: [], land: "FR" });
    // 10.500,00 € im Vorjahr: 2026 gilt schon die Steuer des Ziellands
    await expect(verkauf("2026-01-05", 10_000, { land: "FR", leistungstag: "2026-01-05" })).rejects.toThrow("lagen 2025 über");
    const ids = [await verkauf("2026-01-10", -60_000), await verkauf("2026-01-11", -40_000), await verkauf("2026-01-12", 30_000)];
    await expect(rechnungen.setzeEuVerkaeufe(actor, { bank: ids, kasse: [], land: "FR" })).rejects.toThrow("Tag des ursprünglichen Verkaufs");
    expect(await schwelle(2026)).toBe(0);
    await rechnungen.setzeEuVerkaeufe(actor, { bank: ids, kasse: [], land: "FR", erstattungstag: "2025-11-02" });
    expect([await schwelle(2025), await schwelle(2026)]).toEqual([950_000, 30_000]);
    await verkauf("2026-01-20", 10_000, { land: "FR", leistungstag: "2026-01-20" });
    expect(await schwelle(2026)).toBe(40_000);
    // „Zählt nicht“ braucht keinen Tag
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [await verkauf("2026-01-21", -5_000)], kasse: [], land: null });
    expect(await schwelle(2026)).toBe(40_000);
  });

  it("bucht Erstattungen mit Land nicht gesammelt, weil jede ihren eigenen Verkaufstag hat", async () => {
    const transactionIds = await aufbau.umsaetze(
      { datum: "10.01.26", betrag: "-11,90", zweck: "Retoure 1" },
      { datum: "11.01.26", betrag: "-23,80", zweck: "Retoure 2" },
    );
    const kategorie = { kategorie: "erloese", steuersatz: 1900, oss: { land: "FR", leistungstag: "2026-01-10" } } as const;
    await expect(bank.kategorisiereUmsaetze(actor, { transactionIds, kategorie })).rejects.toThrow("Buche sie einzeln");
    expect(await sql`select 1 from allocations`).toHaveLength(0);
  });
});
