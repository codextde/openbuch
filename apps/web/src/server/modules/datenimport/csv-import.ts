import {
  CSV_DELIMITER_LABEL,
  CSV_IMPORT_FIELDS,
  CSV_IMPORT_KINDS,
  CSV_ENCODING_LABEL as ENCODING,
  type CsvTable,
  isDatevStammdaten,
  parseDatevStammdaten,
  type ColumnMapping,
  mappingProblem,
  neueEinheiten,
  type PlannedRow,
  readCsvTable,
  suggestMapping,
} from "@haben/import";
import { assetDateIssue } from "@haben/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { csv } from "../archiv/index.ts";
import { assetImportStichtagProblem, insertImportedAssets, planAssetImport } from "../buchhaltung/index.ts";
import { importierteMitarbeiterAnlegen, planMitarbeiterImport } from "../lohn/index.ts";
import {
  applyContactUpdateImport,
  applyDatevContactImport,
  applyArticleUpdateImport,
  insertImportedArticles,
  einheitenAnlegen,
  gepruefteKontakte,
  importierteKontakteAnlegen,
  listUnits,
  planArticleImport,
  planArticleUpdateImport,
  planContactImport,
  planContactUpdateImport,
  planDatevContactImport,
} from "../stammdaten/index.ts";

/*
 * CSV-Import von Kontakten, Artikeln und Anlagen (docs/csv-import.md). Vorschau und Import lesen dieselbe Datei mit
 * denselben Einstellungen; der Import plant in seiner Transaktion neu, damit zwischen Vorschau und Klick angelegte
 * Datensätze als Dubletten zählen. Übernommen werden neue Zeilen und auf Wunsch Änderungen an vorhandenen Kontakten und
 * Artikeln, alle in einer Transaktion: Scheitert eine, bleibt nichts angelegt. Eine DATEV-Datei „Debitoren/Kreditoren“ (EXTF Kategorie 16) erkennt der Import am Kopf und liest sie
 * nach dem DATEV-Format statt mit Spaltenzuordnung; ihre Vorschläge an vorhandene Kontakte gelten nur, wenn `confirm`
 * ihre Zeile nennt. Die Vorschau rechnet immer ohne die gewählten Zeilen und sagt je Zeile, ob es eine Wahl gibt.
 */

export class CsvImportError extends UserError {}

export const csvImportOptionsSchema = z.object({
  kind: z.enum(CSV_IMPORT_KINDS),
  encoding: z.enum(["auto", "utf-8", "windows-1252"]).default("auto"),
  delimiter: z.enum(["auto", ";", ",", "\t"]).default("auto"),
  /** Feld → Spalte; null = Vorschlag nach Spaltennamen */
  mapping: z.record(z.string(), z.int().min(0).nullable()).nullable().default(null),
  /** Erster Tag in Haben, nur für Anlagen */
  stichtag: z.iso.date().nullable().default(null),
  /** DATEV-Stammdaten: erste Zeile je bestätigtem Vorschlag, einem vorhandenen Kontakt die Nummer zu geben */
  confirm: z.array(z.int().min(1)).max(5000).default([]),
  /**
   * Zeilen, die statt übersprungen als neuer Kontakt angelegt werden: Dubletten, bei denen nur die E-Mail-Adresse übereinstimmt
   * (#4167), und bei DATEV-Stammdaten die erste Zeile je Vorschlag über den Namen
   */
  createNew: z.array(z.int().min(1)).max(5000).default([]),
  /** Nur Artikel: vorhandene Nummern wie bisher überspringen oder ihre Importfelder aktualisieren */
  existingArticles: z.enum(["ueberspringen", "aktualisieren"]).default("ueberspringen"),
  /** Nur Kontakte: vorhandene überspringen oder mit den gefüllten Zellen aktualisieren */
  existingContacts: z.enum(["ueberspringen", "aktualisieren"]).default("ueberspringen"),
  /** Nur Artikel: Einheiten der Datei, die es noch nicht gibt, mit anlegen */
  createUnits: z.boolean().default(false),
});

export type CsvImportOptions = z.output<typeof csvImportOptionsSchema>;

function readTable(bytes: Uint8Array, options: CsvImportOptions): CsvTable {
  const result = readCsvTable(bytes, options);
  if (!result.ok) throw new CsvImportError(result.error);
  return result.table;
}

function mappingFor(table: CsvTable, options: CsvImportOptions): ColumnMapping {
  const fields = CSV_IMPORT_FIELDS[options.kind];
  if (!options.mapping) return suggestMapping(table.header, fields);
  const mapping = Object.fromEntries(fields.map((f) => [f.key, options.mapping?.[f.key] ?? null]));
  const problem = mappingProblem(mapping, table.header, fields);
  if (problem) throw new CsvImportError(`${problem}.`);
  return mapping;
}

/** Was neu angelegt wird */
const fresh = <T>(rows: readonly PlannedRow<T>[]): T[] => rows.flatMap((r) => (r.status === "neu" ? [r.value] : []));

/** Gewählte Dubletten mit gleicher E-Mail-Adresse werden neue Zeilen; ist inzwischen mehr gleich, bleiben sie Dubletten */
const withChosen = <T>(rows: readonly PlannedRow<T>[], lines: ReadonlySet<number>): PlannedRow<T>[] =>
  rows.map((row) =>
    row.status === "dublette" && row.createAnyway !== undefined && lines.has(row.line)
      ? { line: row.line, title: row.title, status: "neu", value: row.createAnyway, message: null }
      : row,
  );

type PreviewStatus = "neu" | "geaendert" | "unveraendert" | "zuordnen" | "dublette" | "fehler";
type PreviewCounts = { neu: number; dublette: number; fehler: number; zuordnen?: number; geaendert?: number; unveraendert?: number };
const importCounts = (rows: readonly { status: PreviewStatus }[]) => ({
  neu: rows.filter((r) => r.status === "neu").length,
  dublette: rows.filter((r) => r.status === "dublette").length,
  fehler: rows.filter((r) => r.status === "fehler").length,
});
const articleCounts = (rows: readonly { status: PreviewStatus }[]) => ({
  ...importCounts(rows),
  geaendert: rows.filter((r) => r.status === "geaendert").length,
  unveraendert: rows.filter((r) => r.status === "unveraendert").length,
});
const counted = (rows: readonly { status: PreviewStatus }[]) => ({ ...importCounts(rows), zuordnen: rows.filter((r) => r.status === "zuordnen").length });

/** Ob vorhandene Datensätze sich ändern statt übersprungen zu werden */
const aktualisiert = ({ kind, existingArticles, existingContacts }: CsvImportOptions) =>
  (kind === "artikel" && existingArticles === "aktualisieren") || (kind === "kontakte" && existingContacts === "aktualisieren");

/** DATEV-Stammdaten lesen; nur Kontakte haben Debitoren und Kreditoren */
function readDatev(bytes: Uint8Array, options: CsvImportOptions) {
  if (options.kind !== "kontakte") throw new CsvImportError("Das ist eine DATEV-Datei „Debitoren/Kreditoren“; sie gehört zu den Kontakten.");
  const result = parseDatevStammdaten(bytes, options.encoding);
  if (!result.ok) throw new CsvImportError(result.error);
  return result;
}

interface PlanRow {
  status: PreviewStatus;
  line: number;
  title: string;
  message: string | null;
  createAnyway?: unknown;
  aenderungen?: { feld: string; vorher: string; nachher: string }[];
}

/**
 * Plan je Art: die Zeilen, `problem` sperrt den ganzen Import (etwa ein Stichtag in einem gebuchten Jahr), `insert`
 * legt die neuen Zeilen in der Transaktion an.
 */
async function plan(
  q: Db | Tx,
  table: CsvTable,
  mapping: ColumnMapping,
  options: CsvImportOptions,
): Promise<{
  rows: readonly PlanRow[];
  problem: string | null;
  apply: (tx: Tx, actor: string) => Promise<{ created: number; updated?: number }>;
  /** Zeilen der Datei je Kontakt, wenn es mehrere sind */
  lines?: ReadonlyMap<number, number[]>;
  /** Einheiten der Datei, die es noch nicht gibt */
  units?: string[];
}> {
  if (options.kind === "kontakte") {
    const zeilen = gepruefteKontakte(table, mapping);
    const lines = new Map(zeilen.map((zeile) => [zeile.line, zeile.lines]));
    const chosen = new Set(options.createNew);
    if (options.existingContacts === "aktualisieren") {
      const rows = (await planContactUpdateImport(q, zeilen)).map((row) => (row.status === "dublette" ? withChosen([row], chosen)[0]! : row));
      return { rows, problem: null, lines, apply: (tx, actor) => applyContactUpdateImport(tx, actor, rows) };
    }
    const rows = withChosen(await planContactImport(q, zeilen), chosen);
    return { rows, problem: null, lines, apply: async (tx, actor) => ({ created: await importierteKontakteAnlegen(tx, actor, fresh(rows)) }) };
  }
  if (options.kind === "artikel") {
    const units = neueEinheiten(
      table,
      mapping,
      (await listUnits(q)).map((unit) => unit.label),
    );
    const dazu = options.createUnits ? units : [];
    const mitEinheiten = (artikel: (tx: Tx) => Promise<{ created: number; updated?: number }>) => async (tx: Tx) => {
      await einheitenAnlegen(tx, dazu);
      return artikel(tx);
    };
    if (options.existingArticles === "aktualisieren") {
      const rows = await planArticleUpdateImport(q, table, mapping, dazu);
      return { rows, problem: null, units, apply: mitEinheiten((tx) => applyArticleUpdateImport(tx, rows)) };
    }
    const rows = await planArticleImport(q, table, mapping, dazu);
    return { rows, problem: null, units, apply: mitEinheiten(async (tx) => ({ created: await insertImportedArticles(tx, fresh(rows)) })) };
  }
  if (options.kind === "mitarbeiter") {
    const rows = await planMitarbeiterImport(q, table, mapping);
    return { rows, problem: null, apply: async (tx) => ({ created: await importierteMitarbeiterAnlegen(tx, fresh(rows)) }) };
  }
  if (!options.stichtag) throw new CsvImportError("Für Anlagen fehlt der erste Tag in Haben.");
  // Vor den Zeilen: Der Plan der degressiven AfA rechnet schon mit dem Jahr des Stichtags (#3804)
  const late = assetDateIssue(options.stichtag);
  if (late) throw new CsvImportError(`Erster Tag in Haben: ${late}`);
  const rows = await planAssetImport(q, table, mapping, options.stichtag);
  return {
    rows,
    problem: await assetImportStichtagProblem(q, options.stichtag),
    apply: async (tx) => ({ created: await insertImportedAssets(tx, fresh(rows)) }),
  };
}

export async function previewCsvImport(bytes: Uint8Array, options: CsvImportOptions) {
  if (isDatevStammdaten(bytes)) {
    const parsed = readDatev(bytes, options);
    const rows = await planDatevContactImport(db, parsed.rows);
    return {
      kind: options.kind,
      source: "datev" as "csv" | "datev",
      encoding: ENCODING[parsed.encoding],
      delimiter: CSV_DELIMITER_LABEL[";"],
      header: [] as string[],
      fields: [] as { key: string; label: string; hint: string | null }[],
      mapping: {} as ColumnMapping,
      problem: null as string | null,
      units: [] as string[],
      counts: counted(rows) as PreviewCounts,
      rows: rows.map((r) => ({
        line: r.line,
        lines: r.lines,
        title: r.title,
        status: r.status as PreviewStatus,
        message: r.message,
        canCreate: r.status === "zuordnen" && r.orNew !== null,
        aenderungen: undefined as PlanRow["aenderungen"],
      })),
    };
  }
  const table = readTable(bytes, options);
  const mapping = mappingFor(table, options);
  const { rows, problem, lines, units = [] } = await plan(db, table, mapping, { ...options, createNew: [] });
  return {
    kind: options.kind,
    source: "csv" as "csv" | "datev",
    encoding: ENCODING[table.encoding],
    delimiter: CSV_DELIMITER_LABEL[table.delimiter],
    header: table.header,
    fields: CSV_IMPORT_FIELDS[options.kind].map(({ key, label, hint }) => ({ key, label, hint: hint ?? null })),
    mapping,
    problem,
    counts: (aktualisiert(options) ? articleCounts(rows) : importCounts(rows)) as PreviewCounts,
    units: options.createUnits ? [] : units,
    rows: rows.map(({ line, title, status, message, createAnyway, aenderungen }) => ({
      line,
      lines: lines?.get(line) ?? [line],
      title,
      status: status as PreviewStatus,
      message,
      canCreate: createAnyway !== undefined,
      ...(aenderungen?.length ? { aenderungen } : {}),
    })),
  };
}

export type CsvImportPreview = Awaited<ReturnType<typeof previewCsvImport>>;

/** Die fehlerhaften Zeilen, wie sie in der Datei stehen, mit dem Grund in der letzten Spalte: zum Ausbessern und Wiedereinlesen */
export async function csvImportFehler(bytes: Uint8Array, options: CsvImportOptions): Promise<Uint8Array> {
  const table = readTable(bytes, options);
  const { rows } = await plan(db, table, mappingFor(table, options), options);
  const fehler = new Map(rows.filter((r) => r.status === "fehler").map((r) => [r.line, r.message]));
  return csv(
    [...table.header, "Fehler"],
    table.rows.flatMap(({ line, cells }) => (fehler.has(line) ? [[...table.header.map((_, i) => cells[i] ?? ""), fehler.get(line)]] : [])),
  );
}

export interface CsvImportResult {
  created: number;
  updated?: number;
  duplicates: number;
  failed: number;
  /** Nur DATEV-Stammdaten: bestätigte und nicht bestätigte Vorschläge an vorhandene Kontakte */
  assigned?: number;
  unconfirmed?: number;
}

const NOTHING = "Nichts zu übernehmen: Alle Zeilen sind Dubletten oder fehlerhaft.";

export async function runCsvImport(actor: string, bytes: Uint8Array, options: CsvImportOptions): Promise<CsvImportResult> {
  if (isDatevStammdaten(bytes)) return runDatevImport(actor, bytes, options);
  const table = readTable(bytes, options);
  const mapping = mappingFor(table, options);
  return withActor(actor, async (tx) => {
    await lock(tx);
    const { rows, problem, apply } = await plan(tx, table, mapping, options);
    if (problem) throw new CsvImportError(problem);
    const counts = articleCounts(rows);
    if (counts.neu + counts.geaendert === 0) throw new CsvImportError(NOTHING);
    const result = await apply(tx, actor);
    return { ...result, duplicates: counts.dublette, failed: counts.fehler };
  });
}

/** Zwei gleichzeitige Importe sähen die Zeilen des anderen nicht und legten sie doppelt an */
const lock = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.csv-import'))`);

async function runDatevImport(actor: string, bytes: Uint8Array, options: CsvImportOptions): Promise<CsvImportResult> {
  const parsed = readDatev(bytes, options);
  const confirmed = new Set(options.confirm);
  const createNew = new Set(options.createNew);
  const both = options.confirm.find((line) => createNew.has(line));
  if (both !== undefined) throw new CsvImportError(`Zeile ${both}: zuordnen oder neu anlegen, nicht beides.`);
  return withActor(actor, async (tx) => {
    await lock(tx);
    const rows = await planDatevContactImport(tx, parsed.rows);
    const counts = counted(rows);
    const chosen = rows.filter((r) => r.status === "zuordnen" && (confirmed.has(r.line) || (createNew.has(r.line) && r.orNew !== null))).length;
    if (counts.neu + chosen === 0)
      throw new CsvImportError(counts.zuordnen > 0 ? "Nichts zu übernehmen: Bestätige einen Vorschlag oder lade eine andere Datei." : NOTHING);
    const { created, assigned } = await applyDatevContactImport(tx, rows, confirmed, createNew);
    return { created, assigned, duplicates: counts.dublette, failed: counts.fehler, unconfirmed: counts.zuordnen - chosen };
  });
}
