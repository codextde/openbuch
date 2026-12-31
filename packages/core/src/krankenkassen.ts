import type { BasisPoints } from "./money.ts";

/*
 * Krankenkassen als Einzugsstellen: Sätze mit Beginn, gewählter U1-Tarif und die Teilnahme am U1-Verfahren (docs/lohn-krankenkassen.md).
 * Zusatzbeitrag und Umlagen legt jede Kasse in ihrer Satzung fest (§ 242 Abs. 1 SGB V, § 9 Abs. 1 AAG). Alle Sätze stehen in der
 * Stammdatendatei nach § 98a SGB IV, die OpenBuch auf Wunsch liest (packages/import/src/stammdatendatei.ts).
 */

/** Umlagesatz U1 mit der Erstattung der Entgeltfortzahlung, die er sichert */
export interface U1Tarif {
  erstattung: BasisPoints;
  satz: BasisPoints;
}

export interface Kassensatz {
  /** Erster Tag des Monats, JJJJ-MM-TT */
  gueltigAb: string;
  zusatzbeitrag: BasisPoints;
  u1Tarife: U1Tarif[];
  /** Erstattung des gewählten Tarifs; null ohne Wahl */
  u1Erstattung: BasisPoints | null;
  u2: BasisPoints;
}

/** Sätze, die am Tag gelten; vor den ersten die ersten */
export const kassensatzAm = <T extends Kassensatz>(saetze: readonly T[], tag: string): T | undefined => {
  const sortiert = [...saetze].sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  return sortiert.findLast((s) => s.gueltigAb <= tag) ?? sortiert[0];
};

/** Satz des gewählten U1-Tarifs; null ohne Wahl */
export const u1Satz = (s: Pick<Kassensatz, "u1Tarife" | "u1Erstattung">): BasisPoints | null =>
  s.u1Tarife.find((t) => t.erstattung === s.u1Erstattung)?.satz ?? null;

/** Höchstens so viele Beschäftigte hat, wer am U1-Verfahren teilnimmt (§ 1 Abs. 1 AAG), in Viertelstellen */
const U1_GRENZE = 30 * 4;
/** Hundertstelstunden in der Woche, bis zu denen jemand als Viertel, halb oder drei Viertel zählt (§ 3 Abs. 1 Satz 6 AAG) */
const ANTEILE = [
  [1000, 1],
  [2000, 2],
  [3000, 3],
] as const;

export interface U1Person {
  eintritt: string;
  austritt: string | null;
  /** Wochenarbeitszeit in Hundertsteln; 0 zählt als Vollzeit, denn ohne Angabe ist sie nicht belegt */
  wochenstunden: number;
}

export interface U1Pruefung {
  /** Anrechenbare Beschäftigte am Ersten jedes Monats, in Hundertsteln (75 = drei Viertel) */
  jeMonat: number[];
  /** Monate mit höchstens 30 */
  kleineMonate: number;
  /** Empfehlung nach dem Vorjahr */
  empfehlung: boolean;
}

/**
 * Teilnahme am U1-Verfahren eines Jahres nach dem Vorjahr: höchstens 30 Beschäftigte in mindestens acht Monaten (§ 3 Abs. 1
 * Satz 2 AAG); bestand der Betrieb nicht das ganze Vorjahr, in der überwiegenden Zahl seiner Monate (Satz 3). Auszubildende
 * (§ 1 Abs. 1 AAG) und schwerbehinderte Menschen (§ 3 Abs. 1 Satz 5 AAG) zählen nicht; sie lässt die aufrufende Stelle weg.
 */
export function u1Pruefung(jahr: number, personen: readonly U1Person[]): U1Pruefung {
  const vorjahr = jahr - 1;
  const viertel = Array.from({ length: 12 }, (_, i) => {
    const tag = `${vorjahr}-${String(i + 1).padStart(2, "0")}-01`;
    return personen
      .filter((p) => p.eintritt <= tag && (p.austritt === null || p.austritt >= tag))
      .reduce((s, p) => s + (p.wochenstunden === 0 ? 4 : (ANTEILE.find(([bis]) => p.wochenstunden <= bis)?.[1] ?? 4)), 0);
  });
  const besetzt = viertel.filter((n) => n > 0);
  const kleineMonate = viertel.filter((n) => n <= U1_GRENZE).length;
  const ganzesJahr = besetzt.length === 12;
  const kleineBesetzt = besetzt.filter((n) => n <= U1_GRENZE).length;
  return {
    jeMonat: viertel.map((n) => n * 25),
    kleineMonate,
    // Ohne Vorjahr zählt, was für das Jahr zu erwarten ist (Satz 4)
    empfehlung: ganzesJahr ? kleineMonate >= 8 : besetzt.length === 0 || kleineBesetzt * 2 > besetzt.length,
  };
}

/**
 * Namen aus der Krankenkassenliste des GKV-Spitzenverbands vom 29.12.2026 (https://www.gkv-spitzenverband.de/krankenkassenliste.pdf),
 * als Vorschläge beim Anlegen. Betriebsnummern und Umlagesätze nennt die Liste nicht.
 */
export const KRANKENKASSEN_NAMEN = [
  "AOK – Die Gesundheitskasse für Niedersachsen",
  "AOK – Die Gesundheitskasse in Hessen",
  "AOK Baden-Württemberg",
  "AOK Bayern",
  "AOK Bremen/Bremerhaven",
  "AOK Nordost",
  "AOK NordWest",
  "AOK PLUS",
  "AOK Rheinland/Hamburg",
  "AOK Rheinland-Pfalz/Saarland",
  "AOK Sachsen-Anhalt",
  "Audi BKK",
  "BAHN-BKK",
  "BARMER",
  "BERGISCHE KRANKENKASSE",
  "Bertelsmann BKK",
  "Betriebskrankenkasse der G.M. Pfaff AG",
  "Betriebskrankenkasse EWE",
  "Betriebskrankenkasse Miele",
  "Betriebskrankenkasse Mobil",
  "Betriebskrankenkasse PricewaterhouseCoopers",
  "Betriebskrankenkasse Technoform",
  "BIG direkt gesund",
  "BKK Akzo Nobel Bayern",
  "BKK B. Braun Aesculap",
  "BKK Deutsche Bank AG",
  "BKK Diakonie",
  "BKK EUREGIO",
  "BKK evm",
  "BKK exklusiv",
  "BKK Faber-Castell & Partner",
  "BKK firmus",
  "BKK Freudenberg",
  "BKK GILDEMEISTER SEIDENSTICKER",
  "BKK Groz-Beckert",
  "BKK Herkules",
  "BKK Linde",
  "BKK MAHLE",
  "bkk melitta hmr",
  "BKK mkk – meine krankenkasse",
  "BKK MTU",
  "BKK Pfalz",
  "BKK ProVita",
  "BKK Public",
  "BKK Rieker.RICOSTA.Weisser",
  "BKK Salzgitter",
  "BKK Scheufelen",
  "BKK Schwarzwald-Baar-Heuberg",
  "BKK VDN",
  "BKK VerbundPlus",
  "BKK WERRA-MEISSNER",
  "BKK WIRTSCHAFT & FINANZEN",
  "BKK_DürkoppAdler",
  "BKK24",
  "BKK-Würth",
  "BMW BKK",
  "Bosch BKK",
  "Continentale Betriebskrankenkasse",
  "DAK-Gesundheit",
  "Debeka BKK",
  "energie-Betriebskrankenkasse",
  "EY Betriebskrankenkasse",
  "Handelskrankenkasse (hkk)",
  "Heimat Krankenkasse",
  "HEK – Hanseatische Krankenkasse",
  "IKK – Die Innovationskasse",
  "IKK classic",
  "IKK gesund plus",
  "IKK Südwest",
  "KARL MAYER BKK",
  "Kaufmännische Krankenkasse – KKH",
  "KNAPPSCHAFT",
  "Koenig & Bauer BKK",
  "Krones Betriebskrankenkasse",
  "Mercedes-Benz BKK",
  "Merck BKK",
  "mhplus Betriebskrankenkasse",
  "novitas bkk",
  "Pronova BKK",
  "R+V Betriebskrankenkasse",
  "Salus BKK",
  "SECURVITA BKK",
  "Siemens-Betriebskrankenkasse (SBK)",
  "SKD BKK",
  "SVLFG",
  "Südzucker BKK",
  "Techniker Krankenkasse",
  "TUI BKK",
  "VIACTIV Krankenkasse",
  "vivida bkk",
  "WMF BKK",
  "ZF BKK",
] as const;
