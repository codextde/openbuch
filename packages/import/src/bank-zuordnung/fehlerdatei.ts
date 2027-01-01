import type { CsvRow } from "../csv-import/read.ts";
import type { BankCsvRow } from "./lesen.ts";
import type { MappedRow } from "./parse.ts";

/** Eigener Name, damit keine Spalte einer Bank so heißt */
export const FEHLER_SPALTE = "Fehler (OpenBuch)";

/**
 * Die Zeilen, die der Import nicht übernimmt, als CSV: Kopfzeile und Trennzeichen der Datei, am Ende der Grund. Nach dem
 * Berichtigen lässt sie sich so importieren; der Leser nimmt die Spalte wieder heraus (ohneFehlerspalte).
 */
export function bankFehlerdatei(records: readonly CsvRow[], headerRow: number, rows: readonly MappedRow[], delimiter: string): string {
  const kopf = records[headerRow]!.cells;
  const feld = (text: string) => (text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  // Zellen über die Kopfzeile hinaus bleiben hinter dem Grund stehen: Sie sind oft selbst der Fehler
  const zeile = (cells: readonly string[], grund: string) =>
    [...kopf.map((_, i) => cells[i] ?? ""), grund, ...cells.slice(kopf.length)].map(feld).join(delimiter);
  const fehler = rows.filter((r) => r.errors.length > 0);
  const zeilen = fehler.map((r) => zeile(records.find((x) => x.line === r.line)?.cells ?? [], r.errors.join(" ")));
  return `\ufeff${[zeile(kopf, FEHLER_SPALTE), ...zeilen].join("\r\n")}\r\n`;
}

export function ohneFehlerspalte(records: BankCsvRow[]): BankCsvRow[] {
  const spalte = records.map((r) => r.cells.indexOf(FEHLER_SPALTE)).find((i) => i >= 0);
  if (spalte === undefined) return records;
  // Hört die Datei erst in der Spalte mit dem Grund auf, ist die Zeile davor vollständig
  return records.map(({ end, ...r }) => ({
    ...r,
    cells: r.cells.toSpliced(spalte, 1),
    ...(end && { end: r.cells.length === spalte + 1 ? ("line-break" as const) : end }),
  }));
}
