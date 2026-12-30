import { z } from "zod";

/*
 * Filter und Reihenfolge, die alle Listen der API gleich verstehen: Nummer, Zeitraum, geändert seit, Sortierung. Wer
 * abgleicht, fragt mit `updatedSince` nur nach dem, was seit dem letzten Lauf anders ist, und blättert mit `cursor`: Ändert
 * sich zwischen zwei Seiten etwas, rückt es ans Ende, statt dass eine andere Zeile übersprungen wird (verzeichnis.ts).
 */

const FELDER = ["date", "dueDate", "number", "gross", "name", "updatedAt"] as const;
type Feld = (typeof FELDER)[number];

const sortierung = <const F extends readonly Feld[]>(felder: F) =>
  z
    .enum(felder.flatMap((feld) => [feld, `-${feld}`] as const) as [F[number] | `-${F[number]}`])
    .optional()
    .describe("Reihenfolge; ein Minus davor kehrt sie um. Zeilen ohne Wert stehen am Ende. Ohne Angabe wie in der Liste von OpenBuch");

const cursor = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
  .refine((value) => !Number.isNaN(Date.parse(value.slice(0, 27))))
  .optional()
  .describe("Nur mit updatedSince: nextCursor der vorigen Seite, sonst mit denselben Filtern");

const tag = z.iso.date().optional();
const nummer = z.string().trim().min(1).max(100).optional();
const seit = z.iso
  .datetime({ offset: true })
  .optional()
  .describe(
    "Nur, was sich ab diesem Zeitpunkt geändert hat, auch durch Zahlung oder Storno, etwa 2026-07-01T00:00:00Z; die älteste Änderung zuerst, weiter mit cursor statt offset. Gelöschtes fehlt",
  );

/** Für Listen von Belegen mit Datum und Nummer */
export const belegFilter = {
  number: nummer.describe("Nur der Beleg mit dieser Nummer, ohne Groß- und Kleinschreibung"),
  dateFrom: tag.describe("Belegdatum ab"),
  dateTo: tag.describe("Belegdatum bis"),
  updatedSince: seit,
  cursor,
  sort: sortierung(FELDER),
};

/** Für Stammdaten ohne Belegdatum */
export const stammdatenFilter = {
  number: nummer.describe("Nur der Eintrag mit genau dieser Nummer, ohne Groß- und Kleinschreibung"),
  updatedSince: seit,
  cursor,
  sort: sortierung(["name", "number", "updatedAt"]),
};

export type ListenFilter = { number?: string; dateFrom?: string; dateTo?: string; updatedSince?: string; cursor?: string; sort?: string };

/** Feld an der Antwort jeder Liste, die sich mit updatedSince abgleichen lässt */
export const naechsteSeite = {
  nextCursor: z.string().nullable().optional().describe("Nur mit updatedSince: als cursor für die nächste Seite schicken, null auf der letzten"),
};
