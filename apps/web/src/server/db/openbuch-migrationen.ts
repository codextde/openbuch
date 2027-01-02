import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type postgres from "postgres";
import liste from "../../../drizzle-openbuch/liste.json";

/*
 * Eigene Migrationen von OpenBuch, getrennt von denen des Originals in drizzle/. Sie laufen immer nach ihnen und haben ein
 * eigenes Verzeichnis und Protokoll, damit neue Migrationen aus Haben sich ohne Umnummerieren übernehmen lassen.
 * Eine neue Migration ist eine SQL-Datei in drizzle-openbuch/ mit einem Eintrag am Ende von liste.json; eine
 * angewendete ändert man nie.
 *
 * Migrationen aus Haben ersetzen manche Datenbankfunktion ganz. Was OpenBuch daran geändert hat, stellt habenErgaenzen
 * deshalb nach jedem Lauf wieder her.
 */

const fingerabdruck = (sql: string) => createHash("sha256").update(sql).digest("hex");

/** Spalten, die Haben später selbst bekam: Die Datei bleibt, wie sie angewendet wurde, und legt sie nur an, wo sie fehlen */
const INZWISCHEN_IN_HABEN: Record<string, string> = { editor_0003_belegangaben: "ALTER TABLE delivery_note_drafts ADD COLUMN " };

function anweisungen(name: string, sql: string): string {
  const spalte = INZWISCHEN_IN_HABEN[name];
  return spalte ? sql.replace(spalte, `${spalte}IF NOT EXISTS `) : sql;
}

export async function openbuchMigrieren(client: postgres.Sql, ordner: string, namen: readonly string[] = liste): Promise<string[]> {
  await client`create schema if not exists drizzle`;
  await client`create table if not exists drizzle.__openbuch_migrations (
    name text primary key, hash text not null, angewendet_at timestamptz not null default now())`;
  const bekannt = new Map((await client<{ name: string; hash: string }[]>`select name, hash from drizzle.__openbuch_migrations`).map((z) => [z.name, z.hash]));
  const neu: string[] = [];
  for (const name of namen) {
    const sql = readFileSync(join(ordner, `${name}.sql`), "utf8");
    const hash = fingerabdruck(sql);
    if (bekannt.has(name)) {
      if (bekannt.get(name) !== hash) throw new Error(`Die OpenBuch-Migration ${name} wurde nach dem Anwenden geändert.`);
      continue;
    }
    await client.begin(async (tx) => {
      await tx.unsafe(anweisungen(name, sql)).simple();
      await tx`insert into drizzle.__openbuch_migrations (name, hash) values (${name}, ${hash})`;
    });
    neu.push(name);
  }
  await habenErgaenzen(client, ordner);
  return neu;
}

/**
 * Setzt die geänderten Fassungen aus drizzle-openbuch/funktionen/ ein und nimmt die eigenen, nur anhängbaren Tabellen in die
 * Liste auf, die „Kette prüfen“ mit dem Audit-Log vergleicht: alle mit haben_append_only und ohne Siegel, wie pruefliste.ts.
 */
async function habenErgaenzen(client: postgres.Sql, ordner: string): Promise<void> {
  const funktionen = join(ordner, "funktionen");
  const dateien = existsSync(funktionen) ? readdirSync(funktionen).filter((name) => name.endsWith(".sql")) : [];
  await client.begin(async (tx) => {
    for (const datei of dateien.sort()) await tx.unsafe(readFileSync(join(funktionen, datei), "utf8")).simple();
    await tx.unsafe(LISTE_ERGAENZEN).simple();
  });
}

/*
 * Die eigenen Tabellen stehen immer hinten und nach Namen geordnet: Der Sollbestand vergleicht den Text der Funktion, und der
 * hinge sonst davon ab, ob eine Installation alle Migrationen auf einmal oder nach und nach bekam.
 */
const LISTE_ERGAENZEN = `do $do$
declare neu text;
begin
  if to_regprocedure('public.haben_audited_append_only_tables()') is null then return; end if;
  select format('select %L::text[]', array_agg(name order by eigen, platz, name collate "C")) into neu from (
    select l.name, false as eigen, l.platz
      from unnest(public.haben_audited_append_only_tables()) with ordinality as l(name, platz) where l.name not like 'openbuch\\_%'
    union
    select c.relname::text, true, 0
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname like 'openbuch\\_%'
       and t.tgfoid = 'public.haben_append_only()'::regprocedure
       and not exists (select 1 from pg_trigger s join pg_proc p on p.oid = s.tgfoid where s.tgrelid = c.oid and p.proname like 'haben\\_seal%')
  ) alle;
  if neu = (select prosrc from pg_proc where oid = 'public.haben_audited_append_only_tables()'::regprocedure) then return; end if;
  execute format('create or replace function public.haben_audited_append_only_tables() returns text[] language sql immutable as %L', neu);
end $do$`;

/** Ob die letzte eigene Migration angewendet ist; ohne eigene Migrationen immer */
export async function openbuchMigriert(client: postgres.Sql, signal: AbortSignal): Promise<boolean> {
  const letzte = (liste as string[]).at(-1);
  if (!letzte) return true;
  const [zeile] = await client<{ da: boolean }[]>`select exists (select 1 from drizzle.__openbuch_migrations where name = ${letzte}) as da`.signal(signal);
  return zeile?.da ?? false;
}
