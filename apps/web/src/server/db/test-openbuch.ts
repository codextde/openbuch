import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { migrieren } from "./test-migrationen.ts";

/*
 * Für Tests, die einen Bestand vor einem Update von Haben anlegen: Der heutige Code liest auch die eigenen Tabellen zum
 * Lohn. Vor dem Update stehen sie leer da, danach legen die eigenen Migrationen sie an.
 */

export async function vorUpdate(sql: postgres.Sql, bisVor: string) {
  await migrieren(sql, bisVor, { vorgriff: true });
  await sql`create table openbuch_mitarbeiter (id uuid primary key, angaben jsonb, updated_at timestamptz default now())`;
  await sql`create table openbuch_mitarbeiter_versionen (id uuid primary key default gen_random_uuid(), employee_id uuid, gueltig_ab date, werte jsonb,
    created_at timestamptz default now(), updated_at timestamptz default now())`;
}

export async function update(sql: postgres.Sql) {
  await sql`drop table openbuch_mitarbeiter, openbuch_mitarbeiter_versionen`;
  await migrieren(sql);
  await openbuchMigrieren(sql, fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url)));
}
