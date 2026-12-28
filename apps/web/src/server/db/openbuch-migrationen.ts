import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type postgres from "postgres";
import liste from "../../../drizzle-openbuch/liste.json";

/*
 * Eigene Migrationen von OpenBuch, getrennt von denen des Originals in drizzle/. Sie laufen immer nach ihnen und haben ein
 * eigenes Verzeichnis und Protokoll, damit neue Migrationen aus Haben sich ohne Umnummerieren übernehmen lassen.
 * Eine neue Migration ist eine SQL-Datei in drizzle-openbuch/ mit einem Eintrag am Ende von liste.json; eine
 * angewendete ändert man nie.
 */

const fingerabdruck = (sql: string) => createHash("sha256").update(sql).digest("hex");

export async function openbuchMigrieren(client: postgres.Sql, ordner: string): Promise<string[]> {
  await client`create schema if not exists drizzle`;
  await client`create table if not exists drizzle.__openbuch_migrations (
    name text primary key, hash text not null, angewendet_at timestamptz not null default now())`;
  const bekannt = new Map((await client<{ name: string; hash: string }[]>`select name, hash from drizzle.__openbuch_migrations`).map((z) => [z.name, z.hash]));
  const neu: string[] = [];
  for (const name of liste) {
    const sql = readFileSync(join(ordner, `${name}.sql`), "utf8");
    const hash = fingerabdruck(sql);
    if (bekannt.has(name)) {
      if (bekannt.get(name) !== hash) throw new Error(`Die OpenBuch-Migration ${name} wurde nach dem Anwenden geändert.`);
      continue;
    }
    await client.begin(async (tx) => {
      await tx.unsafe(sql).simple();
      await tx`insert into drizzle.__openbuch_migrations (name, hash) values (${name}, ${hash})`;
    });
    neu.push(name);
  }
  return neu;
}

/** Ob die letzte eigene Migration angewendet ist; ohne eigene Migrationen immer */
export async function openbuchMigriert(client: postgres.Sql, signal: AbortSignal): Promise<boolean> {
  const letzte = (liste as string[]).at(-1);
  if (!letzte) return true;
  const [zeile] = await client<{ da: boolean }[]>`select exists (select 1 from drizzle.__openbuch_migrations where name = ${letzte}) as da`.signal(signal);
  return zeile?.da ?? false;
}
