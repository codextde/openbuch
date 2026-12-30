import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import liste from "../../../drizzle-openbuch/liste.json";
import { testDatabaseUrl } from "../test-db.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { bestandJeArt } from "./test-siegel-bestand.ts";

/*
 * Eine laufende Installation bekommt die eigenen Migrationen nach und nach, eine neue alle auf einmal. Beide müssen danach
 * dem Sollbestand entsprechen; sonst meldet „Kette prüfen“ auf jeder alten Installation eine geänderte Funktion.
 */
describe.skipIf(!testDatabaseUrl)("Eigene Migrationen nacheinander auf einer gefüllten Datenbank (Postgres)", () => {
  const ordner = (name: string) => fileURLToPath(new URL(`../../../${name}`, import.meta.url));
  let sql: postgres.Sql;

  beforeAll(async () => {
    const name = decodeURIComponent(new URL(testDatabaseUrl!).pathname.slice(1));
    const admin = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
    await admin`drop database if exists ${admin(name)} with (force)`;
    await admin`create database ${admin(name)}`;
    await admin.end();
    sql = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await migrate(drizzle(sql), { migrationsFolder: ordner("drizzle") });
    await bestandJeArt(sql, "SKR03");
    for (const [i] of liste.entries()) await openbuchMigrieren(sql, ordner("drizzle-openbuch"), liste.slice(0, i + 1));
  }, 300_000);
  afterAll(() => sql?.end());

  it("„Kette prüfen“ meldet danach nichts", async () => {
    const { checkIntegrity } = await import("../modules/auswertungen/index.ts");
    const bericht = await checkIntegrity();
    expect(bericht.entries).toBeGreaterThan(0);
    expect(bericht).toMatchObject({ problems: [], truncated: false });
  });
});
