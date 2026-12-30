import type { BasisPoints } from "./money.ts";

/*
 * Umsatzsteuersätze der übrigen EU-Mitgliedstaaten seit Beginn des One-Stop-Shops am 1. Juli 2021, ein Jahreswert (Skill
 * `jahreswerte`). Quelle: „Taxes in Europe Database“ der EU-Kommission, Dienst retrieveVatRates, abgerufen am 29.12.2026
 * (https://ec.europa.eu/taxation_customs/tedb/). `scripts/jahreswerte/eu-saetze.ts` vergleicht die Tabelle mit dem Dienst.
 * Die ermäßigten Sätze von Madeira und den Azoren (Ofício Circulado 25045/2024 der portugiesischen Steuerverwaltung) und die
 * befristeten Spaniens für Lebensmittel (Real Decreto-ley 4/2024, Agencia Tributaria „Novedades 2024“) kennt der Dienst nicht.
 * `von` 2021-07-01 heißt: galt schon bei Beginn. Welcher ermäßigte Satz für eine Ware oder Leistung gilt, sagt das Recht
 * des Ziellands; Nullsätze einzelner Länder (etwa Bücher in Irland) stehen nicht dabei.
 */

export type EuSatzArt = "standard" | "reduced";

export interface EuSteuersatz {
  /** Ländercode nach ISO 3166-1, Griechenland GR */
  land: string;
  art: EuSatzArt;
  satz: BasisPoints;
  /** Erster und letzter Tag der Leistung, ISO; `bis` null = gilt weiter */
  von: string;
  bis: string | null;
  /** Gilt nur in einem Teil des Landes */
  gebiet?: string;
}

/** Beginn des One-Stop-Shops: Umsatzsteuer-Digitalpaket, § 27 Abs. 33 und 34 UStG */
export const OSS_BEGINN = "2021-07-01";

type Zeile = readonly [satz: BasisPoints, von?: string, bis?: string | null, gebiet?: string];

/** Je Land erst der Regelsatz, dann die ermäßigten; ohne Tage durchgehend seit OSS_BEGINN */
const SAETZE: Readonly<Record<string, { standard: readonly Zeile[]; reduced: readonly Zeile[] }>> = {
  AT: { standard: [[2000]], reduced: [[1900, OSS_BEGINN, null, "Jungholz und Mittelberg"], [1300], [1000], [490, "2026-07-01"]] },
  BE: { standard: [[2100]], reduced: [[1200], [600]] },
  BG: { standard: [[2000]], reduced: [[900]] },
  CY: { standard: [[1900]], reduced: [[900], [500], [300, "2024-01-01"]] },
  CZ: {
    standard: [[2100]],
    reduced: [
      [1500, OSS_BEGINN, "2023-12-31"],
      [1000, OSS_BEGINN, "2023-12-31"],
      [1200, "2024-01-01"],
    ],
  },
  DK: { standard: [[2500]], reduced: [] },
  EE: {
    standard: [
      [2000, OSS_BEGINN, "2023-12-31"],
      [2200, "2024-01-01", "2025-06-30"],
      [2400, "2025-07-01"],
    ],
    reduced: [[1300, "2025-01-01"], [900], [500, "2023-01-01", "2024-12-31"]],
  },
  ES: {
    standard: [[2100]],
    reduced: [[1000], [750, "2024-10-01", "2024-12-31"], [500, "2023-01-01", "2024-09-30"], [400], [200, "2024-10-01", "2024-12-31"]],
  },
  FI: {
    standard: [
      [2400, OSS_BEGINN, "2024-08-31"],
      [2550, "2024-09-01"],
    ],
    reduced: [[1400, OSS_BEGINN, "2025-12-31"], [1350, "2026-01-01"], [1000]],
  },
  FR: { standard: [[2000]], reduced: [[1000], [550], [210]] },
  GR: { standard: [[2400]], reduced: [[1700, OSS_BEGINN, null, "einige Ägäisinseln"], [1300], [600], [400, "2024-01-01"]] },
  HR: { standard: [[2500]], reduced: [[1300], [500]] },
  HU: { standard: [[2700]], reduced: [[1800], [500]] },
  IE: { standard: [[2300]], reduced: [[1350], [900], [480, OSS_BEGINN, "2023-06-30"]] },
  IT: { standard: [[2200]], reduced: [[1000], [500], [400]] },
  LT: { standard: [[2100]], reduced: [[1200, "2026-01-01"], [900, OSS_BEGINN, "2025-12-31"], [500]] },
  LU: {
    standard: [
      [1700, OSS_BEGINN, "2022-12-31"],
      [1600, "2023-01-01", "2023-12-31"],
      [1700, "2024-01-01"],
    ],
    reduced: [
      [1400, OSS_BEGINN, "2022-12-31"],
      [1300, "2023-01-01", "2023-12-31"],
      [1400, "2024-01-01"],
      [800, OSS_BEGINN, "2022-12-31"],
      [700, "2023-01-01", "2023-12-31"],
      [800, "2024-01-01"],
      [300],
    ],
  },
  LV: { standard: [[2100]], reduced: [[1200], [500]] },
  MT: { standard: [[1800]], reduced: [[1200, "2024-01-01"], [700], [500]] },
  NL: { standard: [[2100]], reduced: [[900]] },
  PL: { standard: [[2300]], reduced: [[800], [500]] },
  // Je Gebiet der Regelsatz zuerst (euRegelsatz)
  PT: {
    standard: [[2300]],
    reduced: [
      [2200, OSS_BEGINN, null, "Madeira"],
      [1600, OSS_BEGINN, null, "Azoren"],
      [1300],
      [1200, OSS_BEGINN, null, "Madeira"],
      [900, OSS_BEGINN, null, "Azoren"],
      [600],
      [500, OSS_BEGINN, "2024-09-30", "Madeira"],
      [400, OSS_BEGINN, "2024-09-30", "Azoren"],
      [400, "2024-10-01", null, "Azoren und Madeira"],
    ],
  },
  RO: {
    standard: [
      [1900, OSS_BEGINN, "2025-07-31"],
      [2100, "2025-08-01"],
    ],
    reduced: [
      [1100, "2025-08-01"],
      [900, OSS_BEGINN, "2025-07-31"],
      [500, OSS_BEGINN, "2025-07-31"],
    ],
  },
  SE: { standard: [[2500]], reduced: [[1200], [600]] },
  SI: { standard: [[2200]], reduced: [[950], [500]] },
  SK: {
    standard: [
      [2000, OSS_BEGINN, "2024-12-31"],
      [2300, "2025-01-01"],
    ],
    reduced: [
      [1900, "2025-01-01"],
      [1000, OSS_BEGINN, "2024-12-31"],
      [500, "2023-01-01"],
    ],
  },
};

const zeilen = (land: string, art: EuSatzArt, liste: readonly Zeile[]): EuSteuersatz[] =>
  liste.map(([satz, von = OSS_BEGINN, bis = null, gebiet]) => ({ land, art, satz, von, bis, ...(gebiet ? { gebiet } : {}) }));

export const EU_STEUERSAETZE: readonly EuSteuersatz[] = Object.entries(SAETZE).flatMap(([land, s]) => [
  ...zeilen(land, "standard", s.standard),
  ...zeilen(land, "reduced", s.reduced),
]);

/** Länder, in denen die Steuer des Ziellands anfallen kann: die Mitgliedstaaten ohne Deutschland */
export const EU_ZIELLAENDER: readonly string[] = Object.keys(SAETZE);

/** Mitgliedstaat zu einem Ländercode: Monaco zählt zu Frankreich (Art. 7 Abs. 1 MwStSystRL) */
export const steuerland = (code: string): string => {
  const land = code.trim().toUpperCase();
  return land === "MC" ? "FR" : land;
};

/** Die Sätze eines Landes am Tag der Leistung, der Regelsatz zuerst */
export function euSteuersaetzeAm(land: string, tag: string): EuSteuersatz[] {
  const code = steuerland(land);
  return EU_STEUERSAETZE.filter((s) => s.land === code && s.von <= tag && (s.bis === null || tag <= s.bis));
}

/** Teil eines Landes mit eigenem Regelsatz, an der Postleitzahl zu erkennen: 90xx bis 94xx Madeira, 95xx bis 99xx Azoren */
export function euGebiet(land: string, plz: string | null | undefined): string | null {
  const treffer = steuerland(land) === "PT" ? /^\s*(?:PT?-?\s*)?9(\d)/i.exec(plz ?? "") : null;
  if (!treffer) return null;
  return Number(treffer[1]) < 5 ? "Madeira" : "Azoren";
}

/** Regelsatz am Tag der Leistung; mit Postleitzahl der des Gebiets */
export function euRegelsatz(land: string, tag: string, plz?: string | null): BasisPoints | null {
  const saetze = euSteuersaetzeAm(land, tag);
  const gebiet = euGebiet(land, plz);
  return (saetze.find((s) => gebiet !== null && s.gebiet === gebiet) ?? saetze.find((s) => s.art === "standard"))?.satz ?? null;
}

/** Art eines Satzes am Tag der Leistung; null, wenn das Land ihn an diesem Tag nicht kennt */
export const euSatzArt = (land: string, satz: BasisPoints, tag: string): EuSatzArt | null =>
  euSteuersaetzeAm(land, tag).find((s) => s.satz === satz)?.art ?? null;
