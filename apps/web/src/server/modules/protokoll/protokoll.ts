import { and, desc, eq, gte, inArray, lt, notInArray, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type Aktion,
  AKTIONEN,
  benannteTabellen,
  bezeichnung,
  type Feldaenderung,
  feldaenderungen,
  PROTOKOLL_BEREICH_LISTE,
  type ProtokollBereich,
  type ProtokollZiel,
  protokollZiel,
  tabellenName,
} from "../../../openbuch/protokoll/begriffe.ts";
import { db, schema } from "../../db/index.ts";
import { BOM, csvLine, withoutSecrets } from "../archiv/index.ts";

/*
 * Änderungsprotokoll zum Ansehen: Zeilen aus `audit_log`, neueste zuerst, mit altem und neuem Wert. Nur lesend, nur für
 * Inhaber: Das Protokoll enthält auch Lohn und persönliche Angaben. Die Prüfung der Hash-Kette liegt in auswertungen.
 */

export const protokollFilterSchema = z.object({
  /** „technik“: Tabellen, die keiner der Bereiche nennt */
  bereich: z.enum([...PROTOKOLL_BEREICH_LISTE, "technik"] as [ProtokollBereich, ...ProtokollBereich[], "technik"]).optional(),
  /** Konto oder „system“ für alles, was Haben selbst geschrieben hat */
  person: z.string().max(100).optional(),
  von: z.iso.date().optional(),
  bis: z.iso.date().optional(),
  /** Nur ein Datensatz samt den Zeilen, die auf ihn verweisen */
  datensatz: z.uuid().optional(),
  /** Weiter unter dieser Nummer */
  vor: z.number().int().positive().optional(),
});
export type ProtokollFilter = z.output<typeof protokollFilterSchema>;

export const PROTOKOLL_JE_SEITE = 50;
/** So viele Zeilen gehen höchstens in eine CSV-Datei; das ganze Protokoll steht im Jahresarchiv */
export const PROTOKOLL_CSV_MAX = 20_000;

const { auditLog, user } = schema;

/** Beginn eines Tages in deutscher Zeit */
const tagesbeginn = (tag: string, dazu = 0) => sql`((${tag}::date + ${dazu}::int)::timestamp at time zone 'Europe/Berlin')`;

/** Tabellen, deren Zeilen auf einen Datensatz verweisen; über den Index auf Tabelle und Zeile eingegrenzt */
const VERWEISE = ["invoice_id", "document_id", "quote_id", "contact_id", "transaction_id"] as const;
const MIT_VERWEIS = [
  "invoice_lines",
  "invoice_settlements",
  "invoice_attachments",
  "document_splits",
  "document_cancellations",
  "document_settlements",
  "allocations",
  "write_offs",
  "dunnings",
  "quote_lines",
  "contact_persons",
  "cash_entries",
  "openbuch_rueckfragen",
];

function bedingungen({ bereich, person, von, bis, datensatz, vor }: ProtokollFilter): SQL | undefined {
  const verweis = datensatz && sql`coalesce(${auditLog.newValue}, ${auditLog.oldValue})`;
  return and(
    bereich === "technik"
      ? notInArray(auditLog.tableName, benannteTabellen())
      : bereich
        ? inArray(auditLog.tableName, benannteTabellen(bereich))
        : datensatz
          ? undefined
          : inArray(auditLog.tableName, benannteTabellen()),
    person === "system" ? or(sql`${auditLog.actor} is null`, sql`${auditLog.actor} like 'system:%'`) : person ? eq(auditLog.actor, person) : undefined,
    von ? gte(auditLog.at, tagesbeginn(von)) : undefined,
    bis ? lt(auditLog.at, tagesbeginn(bis, 1)) : undefined,
    datensatz
      ? or(
          eq(auditLog.rowId, datensatz),
          and(inArray(auditLog.tableName, MIT_VERWEIS), or(...VERWEISE.map((feld) => sql`${verweis} ->> ${feld} = ${datensatz}`))),
        )
      : undefined,
    vor ? lt(auditLog.seq, vor) : undefined,
  );
}

export interface ProtokollZeile {
  nr: number;
  am: Date;
  person: string;
  was: string;
  aktion: Aktion;
  bezeichnung: string;
  felder: Feldaenderung[];
  ziel: ProtokollZiel | null;
  /** Für „Nur dieser Datensatz“; null ohne eigene Kennung */
  datensatz: string | null;
}

type Zeile = Pick<typeof auditLog.$inferSelect, "seq" | "at" | "actor" | "tableName" | "rowId" | "action" | "oldValue" | "newValue">;
const SPALTEN = {
  seq: auditLog.seq,
  at: auditLog.at,
  actor: auditLog.actor,
  tableName: auditLog.tableName,
  rowId: auditLog.rowId,
  action: auditLog.action,
  oldValue: auditLog.oldValue,
  newValue: auditLog.newValue,
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function darstellen(zeile: Zeile, namen: ReadonlyMap<string, string>): ProtokollZeile {
  const alt = withoutSecrets(zeile.tableName, zeile.oldValue, true) as Record<string, unknown> | null;
  const neu = withoutSecrets(zeile.tableName, zeile.newValue, true) as Record<string, unknown> | null;
  const aktion = zeile.action as Aktion;
  return {
    nr: zeile.seq,
    am: zeile.at,
    person: personenName(zeile.actor, namen),
    was: tabellenName(zeile.tableName),
    aktion,
    bezeichnung:
      zeile.tableName === "openbuch_rechte" || zeile.tableName === "user_logins" ? (namen.get(String((neu ?? alt)?.user_id)) ?? "") : bezeichnung(neu ?? alt),
    felder: feldaenderungen(alt, neu),
    ziel: protokollZiel(zeile.tableName, zeile.rowId, aktion, neu ?? alt),
    datensatz: zeile.rowId && UUID.test(zeile.rowId) ? zeile.rowId : null,
  };
}

const personenName = (actor: string | null, namen: ReadonlyMap<string, string>): string =>
  !actor || actor.startsWith("system:") ? "OpenBuch" : (namen.get(actor) ?? "Entfernter Zugang");

/** Namen aller Konten; entfernte stehen noch mit ihrem letzten Stand im Protokoll */
async function personen(): Promise<Map<string, string>> {
  const entfernt = await db
    .select({ id: auditLog.rowId, name: sql<string | null>`${auditLog.oldValue} ->> 'name'` })
    .from(auditLog)
    .where(and(eq(auditLog.tableName, "user"), eq(auditLog.action, "DELETE")));
  const aktiv = await db.select({ id: user.id, name: user.name }).from(user);
  return new Map([
    ...entfernt.flatMap(({ id, name }) => (id && name ? [[id, `${name} (entfernt)`] as const] : [])),
    ...aktiv.map(({ id, name }) => [id, name] as const),
  ]);
}

export async function protokollPersonen(): Promise<{ id: string; name: string }[]> {
  return [...(await personen())].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** Eine Seite des Protokolls; `weiter` ist die Nummer, unter der die nächste beginnt */
export async function protokollSeite(filter: ProtokollFilter): Promise<{ zeilen: ProtokollZeile[]; weiter: number | null }> {
  const rows = await db
    .select(SPALTEN)
    .from(auditLog)
    .where(bedingungen(filter))
    .orderBy(desc(auditLog.seq))
    .limit(PROTOKOLL_JE_SEITE + 1);
  const namen = await personen();
  const zeilen = rows.slice(0, PROTOKOLL_JE_SEITE).map((zeile) => darstellen(zeile, namen));
  return { zeilen, weiter: rows.length > PROTOKOLL_JE_SEITE ? zeilen.at(-1)!.nr : null };
}

/** Dieselbe Auswahl als CSV, je geändertem Feld eine Zeile */
export async function* protokollCsv(filter: ProtokollFilter): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  yield encoder.encode(BOM + csvLine(["Nr.", "Zeitpunkt", "Person", "Datensatz", "Bezeichnung", "Vorgang", "Feld", "Vorher", "Nachher"]));
  const namen = await personen();
  // let: Nummer der letzten Zeile, unter der der nächste Block beginnt
  let vor = filter.vor;
  // let: zählt die ausgegebenen Einträge bis zur Grenze
  for (let anzahl = 0; anzahl < PROTOKOLL_CSV_MAX; ) {
    const rows = await db
      .select(SPALTEN)
      .from(auditLog)
      .where(bedingungen({ ...filter, vor }))
      .orderBy(desc(auditLog.seq))
      .limit(500);
    if (rows.length === 0) return;
    yield encoder.encode(rows.map((zeile) => csvZeilen(darstellen(zeile, namen))).join(""));
    anzahl += rows.length;
    vor = rows.at(-1)!.seq;
  }
}

function csvZeilen({ nr, am, person, was, bezeichnung: name, aktion, felder }: ProtokollZeile): string {
  const kopf = [nr, am.toISOString(), person, was, name, AKTIONEN[aktion]];
  if (felder.length === 0) return csvLine([...kopf, "", "", ""]);
  return felder.map(({ feld, alt, neu }) => csvLine([...kopf, feld, alt, neu])).join("");
}
