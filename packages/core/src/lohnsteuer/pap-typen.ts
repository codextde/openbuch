import type { BasisPoints, Cents } from "../money.ts";

/** Eingaben des PAP, die hier gerechnet werden; geprüft in `index.ts` */
export interface PapEingabe {
  /** Lohnzahlungszeitraum: 1 = Jahr, 2 = Monat, 3 = Woche, 4 = Tag */
  LZZ: 1 | 2 | 3 | 4;
  /** Steuerpflichtiger Arbeitslohn für den Lohnzahlungszeitraum in Cent */
  RE4: Cents;
  /** Steuerklasse 1 bis 6 */
  STKL: 1 | 2 | 3 | 4 | 5 | 6;
  /** Zahl der Freibeträge für Kinder in Tausendsteln (im PAP mit einer Dezimalstelle: 1,5 = 1500) */
  ZKF: number;
  /** 1, wenn der Arbeitnehmer nicht in der gesetzlichen Rentenversicherung pflichtversichert ist */
  KRV: 0 | 1;
  /** 1, wenn der Arbeitnehmer nicht in der Arbeitslosenversicherung pflichtversichert ist */
  ALV: 0 | 1;
  /** Kassenindividueller Zusatzbeitragssatz in Basispunkten (im PAP Prozent: 2,50 % = 250) */
  KVZ: BasisPoints;
  /** 1, wenn der Arbeitnehmer ausschließlich privat krankenversichert ist */
  PKV: 0 | 1;
  /** Beiträge zur privaten Basiskranken- und Pflege-Pflichtversicherung, Monatsbetrag in Cent */
  PKPV: Cents;
  /** Arbeitgeberzuschuss in Cent pro Monat. Im PAP 2025 entscheidet nur, ob es einen Zuschuss gibt (PKV = 2). */
  PKPVAGZ: Cents;
  /** 1, wenn die Besonderheiten der Pflegeversicherung in Sachsen gelten */
  PVS: 0 | 1;
  /** 1, wenn der Arbeitnehmer den Zuschlag für Kinderlose zur Pflegeversicherung zahlt */
  PVZ: 0 | 1;
  /** Zahl der Beitragsabschläge in der Pflegeversicherung für das 2. bis 5. Kind (0 bis 4) */
  PVA: 0 | 1 | 2 | 3 | 4;
  /** Religionsgemeinschaft; größer 0 heißt kirchensteuerpflichtig */
  R: number;
  /** Freibetrag aus den ELStAM für den Lohnzahlungszeitraum in Cent */
  LZZFREIB: Cents;
  /** Hinzurechnungsbetrag aus den ELStAM für den Lohnzahlungszeitraum in Cent */
  LZZHINZU: Cents;
  /** Faktor im Faktorverfahren (Steuerklasse IV) in Tausendsteln; 1000 heißt ohne (im PAP af = 0) */
  f: number;
  /** 1, wenn das 64. Lebensjahr vor Beginn des Kalenderjahres vollendet war (§ 24a EStG) */
  ALTER1: 0 | 1;
  /** Kalenderjahr nach der Vollendung des 64. Lebensjahres; nur mit ALTER1 */
  AJAHR: number;
  /**
   * Kein Merker des PAP: Mindert ein Abkommen die Lohnsteuer, folgt der Solidaritätszuschlag aus der geminderten; ihr Anteil in
   * Promille (Belgien 920). Die Lohnsteuer selbst mindert die Abrechnung (ausland.ts)
   */
  SOLZANTEIL?: number;
}

/** Eingaben für einen sonstigen Bezug (MSONST), alles in Cent */
export interface PapSonstigerBezug {
  /** Sonstiger Bezug */
  SONSTB: Cents;
  /** Darin enthaltene Entschädigungen nach § 24 Nr. 1 EStG */
  SONSTENT: Cents;
  /** Voraussichtlicher Jahresarbeitslohn mit schon gezahlten, ohne diesen sonstigen Bezug */
  JRE4: Cents;
  /** Jahresfreibetrag und Jahreshinzurechnungsbetrag aus den ELStAM */
  JFREIB: Cents;
  JHINZU: Cents;
}

/** Ausgaben des PAP zum sonstigen Bezug in Cent */
export interface PapSonstigerBezugAusgabe {
  STS: Cents;
  SOLZS: Cents;
  /** Bemessungsgrundlage für die Kirchenlohnsteuer */
  BKS: Cents;
}

/** Ausgaben des PAP in Cent */
export interface PapAusgabe {
  /** Für den Lohnzahlungszeitraum einzubehaltende Lohnsteuer */
  LSTLZZ: Cents;
  /** Für den Lohnzahlungszeitraum einzubehaltender Solidaritätszuschlag */
  SOLZLZZ: Cents;
  /** Bemessungsgrundlage für die Kirchenlohnsteuer */
  BK: Cents;
}
