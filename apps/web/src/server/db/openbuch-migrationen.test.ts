import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { createHealthCheck } from "./health.ts";

describe.skipIf(!testDatabaseUrl)("Eigene Migrationen mit eingeschränkter App-Rolle (Postgres)", () => {
  let admin: postgres.Sql;
  let app: postgres.Sql;
  const rolle = `openbuch_migration_app_${process.pid}`;

  beforeAll(async () => {
    admin = await setupTestDb();
    await admin`create role ${admin(rolle)} login password 'openbuch-probe' nosuperuser nocreatedb nocreaterole`;
    const url = new URL(testDatabaseUrl!);
    url.username = rolle;
    url.password = "openbuch-probe";
    const lauf = spawnSync(process.execPath, [fileURLToPath(new URL("./migrate.ts", import.meta.url))], {
      env: { ...process.env, DATABASE_URL: url.href, MIGRATION_DATABASE_URL: testDatabaseUrl! },
      encoding: "utf-8",
      timeout: 60_000,
    });
    expect(lauf.stderr + lauf.stdout).toContain("Migrationen angewendet");
    app = postgres(url.href, { max: 1 });
  });
  afterAll(async () => {
    await app?.end();
    await admin`drop owned by ${admin(rolle)}`;
    await admin`drop role ${admin(rolle)}`;
    await admin.end();
  });

  it("meldet sich über den Healthcheck gesund", async () => {
    expect(await (await createHealthCheck(app)()).json()).toEqual({ status: "pass" });
  });

  it("liest vom eigenen Protokoll nur die Namen und schreibt nichts", async () => {
    await expect(app`select hash from drizzle.__openbuch_migrations`).rejects.toMatchObject({ code: "42501" });
    await expect(app`insert into drizzle.__openbuch_migrations (name, hash) values ('x', 'x')`).rejects.toMatchObject({ code: "42501" });
  });
});
