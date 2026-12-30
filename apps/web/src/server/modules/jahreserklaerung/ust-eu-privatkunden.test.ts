import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* Privatkunden im EU-Ausland in den Zeilen 77, 78 und 81 der Umsatzsteuererklärung; Regel: euUnterDerSchwelle in packages/core/src/eu-schwelle.ts */
describe.skipIf(!testDatabaseUrl)("Umsatzsteuererklärung mit Privatkunden im EU-Ausland (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let ust: typeof import("./ust-erklaerung.ts");
  let oss: typeof import("../oss/index.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    ust = await import("./ust-erklaerung.ts");
    oss = await import("../oss/index.ts");
    aufbau = await ossAufbau(sql);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await aufbau.firma();
  });

  it("Verzicht unter der Schwelle steht in Zeile 78, erst der Umsatz darüber in Zeile 81, die deutsche Steuer davor in Zeile 77", async () => {
    const lyon = await aufbau.kunde();
    await aufbau.rechnung(lyon, {
      treatment: "regulaer",
      satz: 1900,
      euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" },
      netto: 300_000,
      tag: "2026-06-01",
    });
    await oss.speichereOssWechsel("oss", { ab: "2026-07-01", verfahren: "zielland", grund: "verzicht" });
    await aufbau.rechnung(lyon, { netto: 500_000, tag: "2026-07-10" });
    const [zahlung] = await aufbau.umsaetze({ datum: "02.08.26", betrag: "1.210,00", zweck: "Marktplatz" });
    await aufbau.buche(zahlung!, 121_000, { oss: { land: "NL", leistungstag: "2026-07-31" } });
    expect((await ust.ustYear(2026)).figures).toMatchObject({ kz213: 300_000, kz214: 600_000, kz45: 0 });

    // 3.000 + 6.000 + 1.500 €: Dieser Umsatz liegt über der Schwelle
    await aufbau.rechnung(lyon, { netto: 150_000, tag: "2026-08-10" });
    expect((await ust.ustYear(2026)).figures).toMatchObject({ kz213: 300_000, kz214: 600_000, kz45: 150_000, kz21: 0 });
    expect((await ust.ustYear(2027)).figures).toMatchObject({ kz213: 0, kz214: 0, kz45: 0 });
  });
});
