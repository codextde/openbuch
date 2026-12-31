/**
 * Liest aus demselben BMF-Schreiben wie bmf.ts die dritte Spalte: die Pauschbeträge für Übernachtungskosten im Ausland.
 * Sie gelten nur, wenn der Arbeitgeber sie erstattet (R 9.7 Abs. 3 LStR 2023), und liegen deshalb in einer eigenen Datei
 * für `packages/core/src/openbuch/reisekosten/uebernachtung.ts`. Aufruf:
 *   bun scripts/auslandspauschalen/uebernachtung.ts <Schreiben.pdf> packages/core/src/openbuch/reisekosten/uebernachtung-ausland/<Jahr>.json
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseUebersicht } from "./bmf.ts";

/** Beträge in Cent je „Land“ oder „Land – Ort“, dazu das Jahr aus dem Titel der Übersicht */
export function parseUebernachtungen(text: string): { ab: number; naechte: Record<string, number> } {
  const { ab, zeilen } = parseUebersicht(text);
  const uebersicht = text.slice(text.search(/Übersicht über die ab 1\. Januar/));
  const betraege = [...uebersicht.matchAll(/^.*?\s{2,}\d+\s+\d+\s+(\d+)\s*$/gm)].map((m) => Number(m[1]) * 100);
  if (betraege.length !== zeilen.length) throw new Error(`${zeilen.length} Orte, aber ${betraege.length} Beträge für Übernachtungen`);
  return { ab, naechte: Object.fromEntries(zeilen.map((z, i) => [z.ort ? `${z.land} – ${z.ort}` : z.land, betraege[i]!])) };
}

if (import.meta.main) {
  const [pdf, out] = process.argv.slice(2);
  if (!pdf || !out) throw new Error("Aufruf: bun scripts/auslandspauschalen/uebernachtung.ts <Schreiben.pdf> <Ausgabe.json>");
  const { ab, naechte } = parseUebernachtungen(execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" }));
  const sha256 = createHash("sha256").update(readFileSync(pdf)).digest("hex");
  writeFileSync(out, JSON.stringify({ ab, sha256, naechte }));
  execFileSync("bun", ["--bun", "biome", "format", "--write", out], { stdio: "inherit" });
  console.log(`${out}: ab 1. Januar ${ab}, ${Object.keys(naechte).length} Zeilen`);
}
