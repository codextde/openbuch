import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";

const eigene = fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url));
const haben = fileURLToPath(new URL("../../../drizzle", import.meta.url));

describe("Geänderte Funktionen aus Haben", () => {
  const definiert = (sql: string) => [...sql.matchAll(/create (?:or replace )?function "?(?:public"?\.)?"?(haben_\w+)/gi)].map((t) => t[1]!);
  const dateien = readdirSync(eigene, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".sql"));
  const lies = (name: string) => readFileSync(`${eigene}/${name}`, "utf8");
  const migrationen = readdirSync(haben).filter((name) => name.endsWith(".sql"));

  // Ändert Haben eine dieser Funktionen, gehört die Änderung in unsere Fassung und die Kopfzeile auf die neue Datei
  it("bauen auf der letzten Fassung aus Haben auf", () => {
    for (const name of dateien.filter((datei) => datei.startsWith("funktionen"))) {
      const sql = lies(name);
      const grundlage = /^-- Grundlage: (\S+\.sql)$/m.exec(sql)?.[1];
      for (const funktion of definiert(sql))
        expect({ name, grundlage }).toEqual({
          name,
          grundlage: migrationen.filter((datei) => definiert(readFileSync(`${haben}/${datei}`, "utf8")).includes(funktion)).at(-1),
        });
    }
  });

  it("stehen in funktionen/, nicht in einer Migration", () => {
    const vonHaben = new Set(migrationen.flatMap((datei) => definiert(readFileSync(`${haben}/${datei}`, "utf8"))));
    vonHaben.delete("haben_audited_append_only_tables");
    for (const name of dateien.filter((datei) => !datei.startsWith("funktionen")))
      expect({ name, funktionen: definiert(lies(name)).filter((funktion) => vonHaben.has(funktion)) }).toEqual({ name, funktionen: [] });
  });
});

describe.skipIf(!testDatabaseUrl)("Prüfliste nach einer Migration aus Haben (Postgres)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  });
  afterAll(() => sql?.end());

  it("nimmt die eigenen, nur anhängbaren Tabellen wieder auf", async () => {
    await sql.unsafe(`create table openbuch_probe_nachweis (id uuid primary key);
      create trigger openbuch_probe_nachweis_fest before update or delete on openbuch_probe_nachweis for each row execute function haben_append_only();
      create table openbuch_probe_offen (id uuid primary key);`);
    const liste = async () => (await sql<{ t: string[] }[]>`select haben_audited_append_only_tables() as t`)[0]!.t;
    const vorher = (await liste()).filter((name) => !name.startsWith("openbuch_probe"));
    // So ersetzt eine Migration aus Haben die Liste: ganz und ohne unsere Tabellen
    const nurHaben = vorher.filter((name) => !name.startsWith("openbuch_"));
    await sql.unsafe(
      `create or replace function haben_audited_append_only_tables() returns text[] language sql immutable as $$ select array[${nurHaben.map((name) => `'${name}'`).join(",")}]::text[] $$`,
    );
    await openbuchMigrieren(sql, eigene);
    expect((await liste()).sort()).toEqual([...vorher, "openbuch_probe_nachweis"].sort());
    await openbuchMigrieren(sql, eigene);
    expect(await liste()).toHaveLength(vorher.length + 1);
  });
});
