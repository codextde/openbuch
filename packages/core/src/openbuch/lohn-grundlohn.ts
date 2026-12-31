import { mitDienstwagen } from "../lohnabrechnung/dienstwagen-bezug.ts";
import type { LohnStammdaten } from "../lohnabrechnung/typen.ts";
import type { Cents } from "../money.ts";
import { zuschussBetrag } from "./lohn-vorsorge.ts";

/*
 * Grundlohn für die Grenzen der Zuschläge nach § 3b EStG: der laufende Lohn der regelmäßigen Arbeitszeit mit Sachbezügen, festen Zulagen,
 * vermögenswirksamen Leistungen und den nach § 3 Nr. 63 EStG steuerfreien Beiträgen, ohne Überstunden und ohne steuerfreie oder pauschal
 * besteuerte Bezüge (R 3b Abs. 2 LStR; ab 2027 so im Gesetz, § 3b Abs. 2 Satz 1 EStG i. d. F. des Gesetzes vom 21.12.2026, BGBl. I Nr. 408).
 * Umgewandelter Lohn für die Betriebsrente gehört als Beitrag dazu und mindert ihn deshalb nicht.
 */

/** Was im Monat neben Gehalt oder Stundenlohn zum Grundlohn zählt */
export function grundlohnZusaetze(
  s: Pick<LohnStammdaten, "dienstwagen" | "fahrraeder" | "vorsorge" | "vwl">,
  zulagen: Cents,
  jahr: number,
  monat: number,
): Cents {
  const m = `${jahr}-${String(monat).padStart(2, "0")}`;
  const vorsorge = (s.vorsorge ?? [])
    .filter((v) => !v.ruht && v.abstand === 1 && !v.einmalzahlung && v.ab.slice(0, 7) <= m && (v.bis === null || v.bis.slice(0, 7) >= m))
    .reduce((n, v) => n + v.arbeitgeber + zuschussBetrag(v), 0);
  const { vorsorge: _, ...ohneVorsorge } = s;
  return zulagen + vorsorge + (mitDienstwagen(undefined, ohneVorsorge, jahr, monat)?.steuerMonatlich ?? 0);
}

/** Grundlohn je Stunde mit den Zusätzen, die auf das 4,35fache der Wochenstunden verteilt werden */
export const grundlohnMitZusaetzen = (jeStunde: Cents | null, zusaetze: Cents, wochenstunden: number): Cents | null =>
  jeStunde === null || wochenstunden === 0 ? jeStunde : jeStunde + Math.round((zusaetze * 10_000) / (wochenstunden * 435));
