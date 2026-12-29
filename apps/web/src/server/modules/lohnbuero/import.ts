import type { Kontenrahmen, LohnbueroPosten, LohnbueroZiel, LohnbueroZuordnung } from "@haben/core";
import { LOHNBUERO_ART_KEYS } from "@haben/core";
import {
  type ColumnMapping,
  isDatevFile,
  LOHNBUERO_CSV_FELDER,
  lohnbueroCsv,
  lohnbueroCsvFehlt,
  lohnbueroCsvTabelle,
  lohnbueroCsvVorschlag,
  lohnbueroDatev,
  mappingProblem,
} from "@haben/import";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { LohnbueroError } from "./eingabe.ts";

/*
 * Datei eines Lohnbüros lesen (packages/import/src/lohnbuero). Gebucht wird nichts: Das Formular zeigt die Zeilen, der Mensch bucht
 * sie. Haben merkt sich die Zuordnung der Konten und Spalten für den nächsten Monat (openbuch_einstellungen, Bereich lohnbuero).
 */

export type LohnbueroDatei =
  | { art: "datev"; kontenrahmen: Kontenrahmen; bezeichnung: string; monate: { monat: string; posten: LohnbueroPosten[] }[]; hinweise: string[] }
  | {
      art: "csv";
      kontenrahmen: Kontenrahmen;
      felder: { key: string; label: string }[];
      header: string[];
      beispiel: string[][];
      spalten: ColumnMapping;
      /** Was an der Auswahl der Spalten noch fehlt; dann gibt es noch keine Posten */
      fehlt: string | null;
      posten: LohnbueroPosten[];
      hinweise: string[];
    };

const einstellungSchema = z.object({
  konten: z.record(z.string(), z.enum([...LOHNBUERO_ART_KEYS, "weglassen"])).default({}),
  spalten: z.record(z.string(), z.record(z.string(), z.number().int().nullable())).default({}),
});
type Einstellung = z.output<typeof einstellungSchema>;

async function einstellung(q: Db | Tx = db): Promise<Einstellung> {
  const [row] = await q.execute<{ werte: unknown }>(sql`select werte from openbuch_einstellungen where bereich = 'lohnbuero'`);
  return einstellungSchema.catch({ konten: {}, spalten: {} }).parse(row?.werte ?? {});
}

export const gemerkteZuordnung = async (): Promise<LohnbueroZuordnung> => (await einstellung()).konten;

const kopf = (header: readonly string[]) => header.map((h) => h.trim().toLowerCase()).join("|");
const GRENZE = 500;

/** Merkt Konten und Spalten für den nächsten Monat; die ältesten fallen über einer Grenze weg */
export async function zuordnungMerken(
  actor: string,
  neu: { konten: Record<string, LohnbueroZiel>; header?: string[]; spalten?: ColumnMapping },
): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.execute(sql`insert into openbuch_einstellungen (bereich) values ('lohnbuero') on conflict do nothing`);
    await tx.execute(sql`select 1 from openbuch_einstellungen where bereich = 'lohnbuero' for update`);
    const alt = await einstellung(tx);
    const konten = Object.fromEntries(Object.entries({ ...alt.konten, ...neu.konten }).slice(-GRENZE));
    const spalten =
      neu.header && neu.spalten ? Object.fromEntries(Object.entries({ ...alt.spalten, [kopf(neu.header)]: neu.spalten }).slice(-20)) : alt.spalten;
    const werte = einstellungSchema.parse({ konten, spalten });
    await tx.execute(sql`update openbuch_einstellungen set werte = ${JSON.stringify(werte)}::jsonb, geaendert_at = now() where bereich = 'lohnbuero'`);
  });
}

function datevLesen(bytes: Uint8Array, eigener: Kontenrahmen): LohnbueroDatei {
  const stapel = (() => {
    try {
      return lohnbueroDatev(bytes, eigener);
    } catch (e) {
      throw new LohnbueroError(e instanceof Error ? e.message : "Der Buchungsstapel lässt sich nicht lesen.");
    }
  })();
  if (stapel.monate.length === 0) throw new LohnbueroError("Der Buchungsstapel enthält keine Buchungen.");
  return { art: "datev", ...stapel };
}

export async function lohnbueroDateiLesen(bytes: Uint8Array, spalten?: ColumnMapping): Promise<LohnbueroDatei> {
  const { kontenrahmen } = await loadCompany();
  if (isDatevFile(bytes)) return datevLesen(bytes, kontenrahmen);
  const gelesen = lohnbueroCsvTabelle(bytes);
  if (!gelesen.ok) throw new LohnbueroError(gelesen.error);
  const { table } = gelesen;
  const wahl = spalten ?? (await einstellung()).spalten[kopf(table.header)] ?? lohnbueroCsvVorschlag(table.header);
  const fehlt = mappingProblem(wahl, table.header, LOHNBUERO_CSV_FELDER) ?? lohnbueroCsvFehlt(wahl);
  const ergebnis = fehlt ? { posten: [], hinweise: [] } : lohnbueroCsv(table, wahl, kontenrahmen);
  return {
    art: "csv",
    kontenrahmen,
    felder: LOHNBUERO_CSV_FELDER.map(({ key, label }) => ({ key, label })),
    header: table.header,
    beispiel: table.rows.slice(0, 5).map((r) => r.cells),
    spalten: wahl,
    fehlt,
    ...ergebnis,
  };
}
