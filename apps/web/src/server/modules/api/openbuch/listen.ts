import { z } from "zod";
import { letzteAenderungen, type BelegArt } from "./aenderungen.ts";

/*
 * Filter und Reihenfolge, die alle Listen der API gleich verstehen: Nummer, Zeitraum, geändert seit, Sortierung. Wer
 * abgleicht, fragt mit `updatedSince` nur nach dem, was seit dem letzten Lauf anders ist, statt alles zu lesen.
 */

const FELDER = ["date", "dueDate", "number", "gross", "name", "updatedAt"] as const;
type Feld = (typeof FELDER)[number];

const sortierung = <const F extends readonly Feld[]>(felder: F) =>
  z
    .enum(felder.flatMap((feld) => [feld, `-${feld}`] as const) as [F[number] | `-${F[number]}`])
    .optional()
    .describe("Reihenfolge; ein Minus davor kehrt sie um. Zeilen ohne Wert stehen am Ende. Ohne Angabe wie in der Liste von OpenBuch");

const tag = z.iso.date().optional();
const nummer = z.string().trim().min(1).max(100).optional();
const seit = z.iso
  .datetime({ offset: true })
  .optional()
  .describe("Nur, was sich ab diesem Zeitpunkt geändert hat, auch durch Zahlung oder Storno, etwa 2026-07-01T00:00:00Z; Gelöschtes fehlt");

/** Für Listen von Belegen mit Datum und Nummer */
export const belegFilter = {
  number: nummer.describe("Nur der Beleg mit dieser Nummer, ohne Groß- und Kleinschreibung"),
  dateFrom: tag.describe("Belegdatum ab"),
  dateTo: tag.describe("Belegdatum bis"),
  updatedSince: seit,
  sort: sortierung(FELDER),
};

/** Für Stammdaten ohne Belegdatum */
export const stammdatenFilter = {
  number: nummer.describe("Nur der Eintrag mit genau dieser Nummer, ohne Groß- und Kleinschreibung"),
  updatedSince: seit,
  sort: sortierung(["name", "number", "updatedAt"]),
};

export type ListenFilter = { number?: string; dateFrom?: string; dateTo?: string; updatedSince?: string; sort?: string };

/** Was die Filter an einer Zeile ansehen; `date` fehlt etwa bei einem Beleg, der noch nicht ausgelesen ist */
export interface ListenZeile {
  id: string;
  number?: string | null;
  date?: string | null;
  dueDate?: string | null;
  gross?: number | null;
  name?: string;
  updatedAt?: Date;
}

const klein = (text: string) => text.toLocaleLowerCase("de");
const NUMMERN = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Statt einer Seite alle Zeilen, gefiltert und geblättert wird danach */
export const ALLE = Number.MAX_SAFE_INTEGER;

/** Ohne einen dieser Filter bleibt die Liste, wie sie ist, und kann in SQL blättern */
export const brauchtOrdnung = ({ number, dateFrom, dateTo, updatedSince, sort }: ListenFilter): boolean =>
  Boolean(number || dateFrom || dateTo || updatedSince || sort);

function vergleich(feld: Feld, a: ListenZeile, b: ListenZeile, richtung: 1 | -1): number {
  const [links, rechts] = [a[feld] ?? null, b[feld] ?? null];
  if (links === null || rechts === null) return links === rechts ? 0 : links === null ? 1 : -1;
  if (typeof links === "string" && typeof rechts === "string") return richtung * NUMMERN.compare(links, rechts);
  return richtung * (Number(links) - Number(rechts));
}

/** Zeilen, die zu den Filtern passen, in der gewünschten Reihenfolge; Gleiche bleiben in der Reihenfolge der Liste */
export function ordne<T>(rows: readonly T[], filter: ListenFilter, zeile: (row: T) => ListenZeile): T[] {
  const { number, dateFrom, dateTo, sort } = filter;
  const seitdem = filter.updatedSince ? new Date(filter.updatedSince).getTime() : null;
  const passend = rows
    .map((row) => ({ row, felder: zeile(row) }))
    .filter(
      ({ felder }) =>
        (!number || klein(felder.number ?? "") === klein(number)) &&
        (!dateFrom || (felder.date ?? "") >= dateFrom) &&
        (!dateTo || (felder.date != null && felder.date <= dateTo)) &&
        (seitdem === null || (felder.updatedAt?.getTime() ?? 0) >= seitdem),
    );
  if (sort) {
    const richtung = sort.startsWith("-") ? -1 : 1;
    const feld = sort.replace("-", "") as Feld;
    passend.sort((a, b) => vergleich(feld, a.felder, b.felder, richtung));
  }
  return passend.map(({ row }) => row);
}

/** Wie `ordne`, der Zeitpunkt der letzten Änderung kommt aus dem Beleg und allem, was an ihm hängt */
export async function ordneBelege<T extends { id: string }>(
  art: BelegArt,
  rows: readonly T[],
  filter: ListenFilter,
  zeile: (row: T) => ListenZeile,
): Promise<T[]> {
  if (!brauchtOrdnung(filter)) return [...rows];
  const geaendert = filter.updatedSince || filter.sort?.endsWith("updatedAt") ? await letzteAenderungen(art) : new Map<string, Date>();
  return ordne(rows, filter, (row) => ({ ...zeile(row), updatedAt: geaendert.get(row.id) }));
}
