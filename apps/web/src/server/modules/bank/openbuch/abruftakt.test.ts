import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Wie oft verbundene Konten von selbst abgerufen werden (Postgres) */

describe.skipIf(!testDatabaseUrl)("Abruftakt (Postgres)", () => {
  let sql: postgres.Sql;
  let takt: typeof import("./abruftakt.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    takt = await import("./abruftakt.ts");
    await sql`delete from openbuch_bankabruf`;
  });
  afterAll(async () => {
    await sql`delete from openbuch_bankabruf`;
    await sql?.end();
  });

  it("ruft ab Werk einmal am Tag ab und auf Wunsch bis zu viermal, nie öfter", async () => {
    const stunden = async () => (await takt.abrufAbstandMs()) / 3_600_000;
    expect(await stunden()).toBe(20);
    await takt.speichereAbruftakt("nutzer-lena", 2);
    expect(await stunden()).toBe(11);
    await takt.speichereAbruftakt("nutzer-lena", 4);
    expect(await takt.ladeAbruftakt()).toBe(4);
    // Viermal in 24 Stunden ist die Grenze ohne den Nutzer
    expect(24 / (await stunden())).toBeLessThanOrEqual(4);
    await expect(sql`update openbuch_bankabruf set je_tag = 6`).rejects.toThrow();
  });
});
