import { addDays } from "../holidays.ts";
import type { Pflegemerkmale } from "./typen.ts";

/** Datum so viele Monate später, JJJJ-MM-TT; gibt es den Tag dort nicht, der letzte des Monats */
function monateSpaeter(iso: string, monate: number): string {
  const [jahr, monat, tag] = iso.split("-").map(Number) as [number, number, number];
  const letzter = new Date(Date.UTC(jahr, monat + monate, 0)).getUTCDate();
  return new Date(Date.UTC(jahr, monat - 1 + monate, Math.min(tag, letzter))).toISOString().slice(0, 10);
}

const monatsanfang = (iso: string) => `${iso.slice(0, 7)}-01`;

/** Tag, an dem ein Lebensjahr vollendet ist: der Tag vor dem Geburtstag (§ 187 Abs. 2, § 188 Abs. 2 BGB); JJJJ-MM-TT */
export function vollendetAm(geburtsdatum: string, jahre: number): string {
  const [jahr, monat, tag] = geburtsdatum.split("-").map(Number) as [number, number, number];
  // Der 29. Februar rutscht in Jahren ohne Schalttag auf den 1. März, vollendet ist das Lebensjahr am 28. Februar
  return addDays(new Date(Date.UTC(jahr + jahre, monat - 1, tag)).toISOString().slice(0, 10), -1);
}

export interface PflegeKind {
  geburtsdatum: string;
  /** Tag, an dem der Nachweis vorlag; null ohne Nachweis, dann zählt das Kind nicht (§ 55 Abs. 3a Satz 1 SGB XI) */
  nachweisAm: string | null;
  /** Nachweis aus dem digitalen Verfahren (DaBPV); er wirkt immer ab der Geburt */
  digital: boolean;
}

export interface PflegePerson {
  geburtsdatum: string;
  /** Beginn der Beschäftigung: Mit ihm beginnt die Frist für den Nachweis beim neuen Arbeitgeber neu */
  eintritt: string;
  /** Elterneigenschaft nachgewiesen, auch für Kinder über 25 oder verstorbene */
  elternteil: boolean;
  kinder: readonly PflegeKind[];
}

/** Bis zu diesem Tag Geborene zählen mit jedem Nachweis ab der Geburt (GKV-Spitzenverband, Grundsätzliche Hinweise vom 28.3.2024, 5.5) */
const IMMER_AB_GEBURT_BIS = "2025-06-30";

/**
 * Erster Tag, ab dem ein Kind zählt. Der Nachweis wirkt ab dem Monat der Geburt, wenn er innerhalb von sechs Monaten
 * vorliegt, sonst ab dem Monat danach (§ 55 Abs. 3a Satz 3 bis 5 SGB XI); beim neuen Arbeitgeber läuft die Frist ab dem
 * Beginn der Beschäftigung.
 */
function zaehltAb(kind: PflegeKind, eintritt: string): string | null {
  if (kind.nachweisAm === null) return null;
  if (kind.digital || kind.geburtsdatum <= IMMER_AB_GEBURT_BIS) return monatsanfang(kind.geburtsdatum);
  const anlass = kind.geburtsdatum > eintritt ? kind.geburtsdatum : eintritt;
  return kind.nachweisAm <= monateSpaeter(anlass, 6) ? monatsanfang(anlass) : monateSpaeter(monatsanfang(kind.nachweisAm), 1);
}

/** Vor diesem Tag Geborene zahlen keinen Zuschlag (§ 55 Abs. 3 Satz 2 SGB XI) */
const OHNE_ZUSCHLAG_VOR = "1940-01-01";

/**
 * Merkmale für den Beitrag zur Pflegeversicherung in einem Monat, aus den Geburtsdaten statt aus Kreuz und Zahl:
 * - Zuschlag für Kinderlose ab dem Monat nach dem, in dem das 23. Lebensjahr vollendet wird, ohne Elterneigenschaft
 *   (§ 55 Abs. 3 Satz 1 SGB XI). Eltern bleibt man auch, wenn die Kinder älter als 25 sind.
 * - Ein Kind zählt für die Abschläge bis zum Ende des Monats, in dem es das 25. Lebensjahr vollendet (Satz 4).
 */
export function pflegemerkmale(person: PflegePerson, jahr: number, monat: number): Pflegemerkmale {
  const erster = `${jahr}-${String(monat).padStart(2, "0")}-01`;
  const zaehlende = person.kinder.filter((k) => {
    const ab = zaehltAb(k, person.eintritt);
    return ab !== null && ab <= erster;
  });
  const kinderUnter25 = zaehlende.filter((k) => vollendetAm(k.geburtsdatum, 25) >= erster).length;
  const elternteil = person.elternteil || zaehlende.length > 0;
  const kinderlosenzuschlag = !elternteil && person.geburtsdatum >= OHNE_ZUSCHLAG_VOR && vollendetAm(person.geburtsdatum, 23) < erster;
  return { kinderlosenzuschlag, kinderUnter25 };
}
