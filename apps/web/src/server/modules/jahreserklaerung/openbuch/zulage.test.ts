import { foerderungKonto } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { TEST_KONTEN, type Testgesellschaft, testgesellschaft } from "./test-gesellschaft.ts";

/** Steuerfreie Zulage von 2.500,00 € neben 10.000,00 € Umsatz: Sie mindert den steuerlichen Gewinn, nicht das Kapital */
describe.skipIf(!testDatabaseUrl)("Steuerfreie Zulage in Gesellschaften (Postgres)", () => {
  let sql: postgres.Sql;
  let g: Testgesellschaft;
  const heute = "2026-12-31";

  beforeAll(async () => {
    sql = await setupTestDb();
    g = await testgesellschaft(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await g.leere();
  });

  const einnahmen = async (kr: "SKR03" | "SKR04") => {
    const { bank, erloes } = TEST_KONTEN[kr];
    await g.buche("2026-03-02", bank, erloes, 10_000_00);
    await g.buche("2026-04-01", bank, foerderungKonto(kr, "investitionszulage"), 2_500_00);
  };

  it.each(["SKR03", "SKR04"] as const)("steht in der Übergabe der GmbH & Co. KG als Zulage, nicht als § 7g EStG (%s)", async (kr) => {
    await g.firma("gmbh_co_kg", kr);
    await g.person(1, "Verwaltungs GmbH", { einlage: 0 });
    await g.person(2, "Kurt Kommanditist", { einlage: 1_000_00, haftsumme: 1_000_00 });
    await g.verteilung(2026, { 1: 0, 2: 1 });
    await einnahmen(kr);
    const { csv: text } = await g.jahr.feststellungUebergabe(2026, "csv", heute);
    expect(text).toContain("Jahresergebnis laut Bilanz;12500,00");
    expect(text).toContain("Steuerfreie Zulagen;-2500,00");
    expect(text).toContain("Steuerlicher Gewinn der Gesellschaft;10000,00");
    expect(text).not.toContain("7g EStG");
  });

  it.each(["SKR03", "SKR04"] as const)("gehört in der GbR mit EÜR zum Kapitalkonto: jeder entnimmt 6.250,00 € und steht bei 0,00 € (%s)", async (kr) => {
    await g.firma("gbr", kr);
    for (const [number, name] of [
      [1, "Vera"],
      [2, "Viktor"],
    ] as const)
      await g.stammdaten.saveGbrPartner(g.actor, { number, name });
    await g.stammdaten.saveGbrShares(g.actor, 2026, [
      { partnerNumber: 1, weight: 1 },
      { partnerNumber: 2, weight: 1 },
    ]);
    await einnahmen(kr);
    for (const partner of [1, 2]) await g.buche("2026-06-01", TEST_KONTEN[kr].entnahme, TEST_KONTEN[kr].bank, 6_250_00, partner);
    const { gewinn } = await g.jahr.euerYear(2026);
    expect(gewinn).toBe(10_000_00);
    // Die Feststellung verteilt weiter den steuerlichen Gewinn
    expect((await g.jahr.gbrReport(2026, gewinn)).rows.map((r) => r.gewinnanteil)).toEqual([5_000_00, 5_000_00]);
    for (const uebergeben of [undefined, gewinn]) {
      const { konten, zulagen } = await g.jahr.gbrKapitalkonten(2026, uebergeben);
      expect(konten.map((k) => [k.gewinnanteil, k.entnahmen, k.ende])).toEqual(Array(2).fill([6_250_00, 6_250_00, 0]));
      expect(zulagen).toBe(2_500_00);
    }
    // Und so geht es ins nächste Jahr
    const folgejahr = await g.jahr.gbrKapitalkonten(2027);
    expect([folgejahr.konten.map((k) => k.anfang), folgejahr.zulagen]).toEqual([[0, 0], 0]);
  });
});
