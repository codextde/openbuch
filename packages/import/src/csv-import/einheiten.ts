import { unitLabelIssues } from "@haben/core";
import type { ColumnMapping } from "./mapping.ts";
import type { CsvTable } from "./read.ts";
import { formulaProblem, parseImportUnit } from "./values.ts";

/**
 * Einheiten der Datei, die es noch nicht gibt und die sich anlegen lassen, je einmal in der Schreibweise, die zuerst
 * vorkommt. `vorhanden` sind alle eigenen Einheiten, auch archivierte: Eine archivierte legt der Import nicht noch einmal an.
 */
export function neueEinheiten(table: CsvTable, mapping: ColumnMapping, vorhanden: readonly string[]): string[] {
  const spalte = mapping.unit;
  if (spalte == null) return [];
  const je = new Map<string, string>();
  for (const { cells } of table.rows) {
    const label = (cells[spalte] ?? "").trim();
    if (je.has(label.toLowerCase()) || parseImportUnit(label, vorhanden).ok) continue;
    if (!formulaProblem(label, "Einheit") && unitLabelIssues(label, vorhanden).length === 0) je.set(label.toLowerCase(), label);
  }
  return [...je.values()];
}
