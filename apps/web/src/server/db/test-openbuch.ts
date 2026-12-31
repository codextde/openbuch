import { fileURLToPath } from "node:url";
import { getTableConfig } from "drizzle-orm/pg-core";
import type postgres from "postgres";
import { abwesenheiten, urlaubBuchungen } from "./openbuch/abwesenheiten.ts";
import * as krankenkassen from "./openbuch/krankenkassen.ts";
import { openbuchEinstellungen } from "./openbuch/lohn.ts";
import { dienstwagenFahrten } from "./openbuch/lohn-fahrzeuge.ts";
import { lohnnotizen } from "./openbuch/lohn-notizen.ts";
import { pfaendungen } from "./openbuch/lohn-vertraege.ts";
import { jahresausgleiche, lohnGrundlagen, lohnKorrekturen } from "./openbuch/lohn-steuer.ts";
import { lohnAusland } from "./openbuch/lohn-ausland.ts";
import { kurzarbeit, kurzarbeitAntraege, kurzarbeitMonate } from "./openbuch/lohn-kurzarbeit.ts";
import { lohnangaben, lohnarten, lohnVortraege } from "./openbuch/lohnbezuege.ts";
import { lohnEnden, svAnlaesse } from "./openbuch/sv-meldungen.ts";
import { uvStunden, uvTarifstellen, uvZuordnungen } from "./openbuch/unfallversicherung.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { migrieren } from "./test-migrationen.ts";

/*
 * Für Tests, die einen Bestand vor einem Update von Haben anlegen: Der heutige Code liest auch die eigenen Tabellen zum
 * Lohn. Vor dem Update stehen sie leer da, danach legen die eigenen Migrationen sie an.
 */

const LEER = [
  ...[krankenkassen.krankenkassen, krankenkassen.krankenkassenSaetze, lohnarten, lohnangaben, lohnVortraege, openbuchEinstellungen, svAnlaesse],
  ...[abwesenheiten, urlaubBuchungen, jahresausgleiche, lohnGrundlagen, lohnKorrekturen, dienstwagenFahrten, pfaendungen],
  ...[lohnEnden, lohnAusland, kurzarbeit, kurzarbeitMonate, kurzarbeitAntraege, uvTarifstellen, uvZuordnungen, uvStunden, lohnnotizen],
].map(getTableConfig);

export async function vorUpdate(sql: postgres.Sql, bisVor: string) {
  await migrieren(sql, bisVor, { vorgriff: true });
  await sql`create table openbuch_mitarbeiter (id uuid primary key, angaben jsonb, updated_at timestamptz default now())`;
  await sql`create table openbuch_mitarbeiter_versionen (id uuid primary key default gen_random_uuid(), employee_id uuid, gueltig_ab date, werte jsonb,
    created_at timestamptz default now(), updated_at timestamptz default now())`;
  for (const t of LEER) await sql.unsafe(`create table ${t.name} (${t.columns.map((c) => `${c.name} ${c.getSQLType()}`).join(", ")})`);
}

export async function update(sql: postgres.Sql) {
  await sql.unsafe(`drop table openbuch_mitarbeiter, openbuch_mitarbeiter_versionen, ${LEER.map((t) => t.name).join(", ")}`);
  await migrieren(sql);
  await openbuchMigrieren(sql, fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url)));
}
