import { EMPFEHLUNG_STEUER, EMPFEHLUNG_ZEITRAEUME, EMPFEHLUNGEN, type Empfehlung, type EmpfehlungSteuer, type EmpfehlungZeitraum } from "./begriffe.ts";

export interface KanzleiEmpfehlung {
  empfehlung: Empfehlung | null;
  empfehlungZeitraum: EmpfehlungZeitraum | null;
  empfehlungSteuer: EmpfehlungSteuer | null;
  empfehlungNotiz: string;
}

/**
 * Der letzte abgeschlossene Zeitraum als Jahr und Schlüssel des DATEV-Exports („01“ bis „12“, „Q1“ bis „Q4“, leer = Jahr).
 * Das Wirtschaftsjahr heißt nach dem Jahr, in dem es endet; Quartale zählen ab seinem Beginn.
 */
export function letzterZeitraum(art: EmpfehlungZeitraum, heute: string, beginnMonat: number): { year: number; key: string } {
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];
  const seitBeginn = (monat - beginnMonat + 12) % 12;
  // Monate zurück bis in den letzten abgeschlossenen Zeitraum
  const zurueck = art === "monat" ? 1 : art === "quartal" ? (seitBeginn % 3) + 1 : seitBeginn + 1;
  const gezaehlt = jahr * 12 + (monat - 1) - zurueck;
  const m = (gezaehlt % 12) + 1;
  const y = Math.floor(gezaehlt / 12);
  const year = beginnMonat > 1 && m >= beginnMonat ? y + 1 : y;
  if (art === "monat") return { year, key: String(m).padStart(2, "0") };
  if (art === "quartal") return { year, key: `Q${Math.floor(((m - beginnMonat + 12) % 12) / 3) + 1}` };
  return { year, key: "" };
}

/** „DATEV-Buchungsstapel, monatlich, mit Steuerschlüssel“ */
export const empfehlungText = ({ empfehlung, empfehlungZeitraum, empfehlungSteuer }: KanzleiEmpfehlung): string =>
  [
    empfehlung && EMPFEHLUNGEN[empfehlung],
    empfehlungZeitraum && EMPFEHLUNG_ZEITRAEUME[empfehlungZeitraum],
    empfehlung === "datev" && empfehlungSteuer && EMPFEHLUNG_STEUER[empfehlungSteuer],
  ]
    .filter(Boolean)
    .join(", ");

/** Womit der DATEV-Download beginnt: der Empfehlung der Kanzlei, soweit es das Jahr zur Auswahl gibt */
export function datevVorgabe(empfehlung: KanzleiEmpfehlung | undefined, years: readonly number[], heute: string, beginnMonat: number) {
  const leer = { year: null, key: "", steuer: "getrennt" as EmpfehlungSteuer };
  if (empfehlung?.empfehlung !== "datev") return leer;
  const steuer = empfehlung.empfehlungSteuer ?? "getrennt";
  const zeitraum = empfehlung.empfehlungZeitraum && letzterZeitraum(empfehlung.empfehlungZeitraum, heute, beginnMonat);
  return zeitraum && years.includes(zeitraum.year) ? { ...zeitraum, steuer } : { ...leer, steuer };
}
