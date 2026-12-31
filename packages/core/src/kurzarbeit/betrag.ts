import { lohnsteuer } from "../lohnsteuer/index.ts";
import type { Cents } from "../money.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/index.ts";
import type { KurzarbeitErgebnis } from "./typen.ts";

/*
 * Höhe des Kurzarbeitergeldes (§§ 105, 106, 153 SGB III, https://www.gesetze-im-internet.de/sgb_3/__106.html): 67 oder 60 % der
 * Differenz zwischen den pauschalierten Nettoentgelten aus Soll- und Ist-Entgelt. Beide werden an der Beitragsbemessungsgrenze der
 * Arbeitslosenversicherung gekappt und auf den nächsten durch 20 teilbaren Euro gerundet (§ 106 Abs. 1 Satz 5). Abzüge sind 20 %
 * Sozialversicherungspauschale, Lohnsteuer ohne Kinderfreibeträge und Solidaritätszuschlag, keine Kirchensteuer (§ 153 Abs. 1).
 *
 * Verglichen mit der „Tabelle zur Berechnung des Kurzarbeitergeldes“ der Bundesagentur für 2026 (kug050, PAP 01/26): alle 423
 * Lohnstufen bis „8.450,00 und mehr“ in den Steuerklassen I bis VI und ohne Steuer, mit beiden Leistungssätzen.
 */

export type Leistungssatz = 1 | 2;
export const LEISTUNGSSATZ_PROZENT: Record<Leistungssatz, number> = { 1: 67, 2: 60 };

/** Merkmale, mit denen das pauschalierte Netto gerechnet wird */
export interface KugMerkmale {
  steuerklasse: 1 | 2 | 3 | 4 | 5 | 6;
  /** Faktor in Tausendsteln, 1000 ohne */
  faktor: number;
  leistungssatz: Leistungssatz;
  /** Wohnsitz in einem Staat, der das Kurzarbeitergeld selbst besteuert: keine Lohnsteuer abziehen (§ 153 Abs. 4 SGB III) */
  ohneSteuer: boolean;
}

/** Jahre, für die die Bundesagentur ihre Tabelle veröffentlicht hat und die Rechnung damit verglichen ist */
export const KUG_TABELLE_GEPRUEFT: readonly number[] = [2026];

/** Auf den nächsten durch 20 teilbaren Euro, ab der Mitte aufwärts, höchstens die Bemessungsgrenze der Arbeitslosenversicherung */
const gerundet = (entgelt: Cents, grenze: Cents): Cents => Math.round(Math.min(entgelt, grenze) / 20_00) * 20_00;

/** Rechnerischer Leistungssatz (Spalte der Tabelle) zu einem Soll- oder Ist-Entgelt; null, wenn das Jahr nicht hinterlegt ist */
export function rechnerischerLeistungssatz(jahr: number, entgelt: Cents, m: KugMerkmale): Cents | null {
  const w = svBeschaeftigtJahr(jahr)?.werte;
  if (!w) return null;
  const brutto = gerundet(entgelt, w.bbgRvAv);
  const steuer = m.ohneSteuer
    ? null
    : lohnsteuer(jahr, {
        LZZ: 2,
        RE4: brutto,
        STKL: m.steuerklasse,
        ZKF: 0,
        KRV: 0,
        ALV: 0,
        R: 0,
        ...(m.faktor !== 1000 ? { f: m.faktor } : {}),
        LZZFREIB: 0,
        LZZHINZU: 0,
        PKV: 0,
        KVZ: w.kvZusatzDurchschnitt,
        PVS: 0,
        PVZ: 0,
        PVA: 0,
      });
  if (steuer && !steuer.ok) return null;
  const netto = brutto - Math.round(brutto / 5) - (steuer ? steuer.LSTLZZ + steuer.SOLZLZZ : 0);
  return Math.round((netto * LEISTUNGSSATZ_PROZENT[m.leistungssatz]) / 100);
}

/**
 * 80 % des Unterschieds zwischen Soll- und Ist-Entgelt, das Soll höchstens bis zur Bemessungsgrenze der Rentenversicherung
 * (§ 163 Abs. 6 SGB VI, § 232a Abs. 2 SGB V, § 57 Abs. 1 SGB XI). Stunden mit Krankengeld in Höhe des Kurzarbeitergeldes zählen nicht
 * mit: Beiträge daraus zahlt die Krankenkasse.
 */
export function fiktivesEntgelt(jahr: number, k: Pick<KurzarbeitErgebnis, "soll" | "ist" | "ausfall" | "krank">): Cents {
  const grenze = svBeschaeftigtJahr(jahr)?.werte.bbgRvAv ?? 0;
  const unterschied = Math.max(Math.min(k.soll, grenze) - Math.min(k.ist, grenze), 0);
  return Math.round((unterschied * 80 * k.ausfall) / (100 * (k.ausfall + k.krank)));
}

/** Angaben eines Monats mit Kurzarbeit; Stunden in Hundertsteln */
export interface KurzarbeitMonat extends KugMerkmale {
  /** Abweichendes Soll-Entgelt, etwa nach dem Durchschnitt der letzten drei Monate (§ 106 Abs. 4); sonst rechnet es die Abrechnung */
  soll?: Cents;
  /** Was außerdem zum Ist-Entgelt zählt: aus anderen Gründen Ausgefallenes, Lohn einer neu aufgenommenen Nebenbeschäftigung (Abs. 2 und 3) */
  istZusatz: Cents;
  /** Ausfallstunden mit Kurzarbeitergeld */
  ausfall: number;
  /** Ausfallstunden mit Krankengeld in Höhe des Kurzarbeitergeldes, weil die Person schon davor krank war (§ 47b Abs. 4 SGB V) */
  krank: number;
  /** Arbeitsstunden des Monats ohne den Ausfall; beginnt oder endet der Lohn im Monat, nur die der Tage mit Lohn */
  sollStunden: number;
  /** Stunden an Feiertagen, die auch wegen der Kurzarbeit ausfielen und nur in Höhe des Kurzarbeitergeldes bezahlt werden (§ 2 Abs. 2 EFZG) */
  feiertag?: number;
  /** Arbeitsstunden der Tage ohne Lohn, vor dem Eintritt, nach dem Austritt oder etwa mit Krankengeld; nur für den Stundenlohn */
  ohneLohn?: number;
}

/**
 * Kurzarbeitergeld eines Monats. Mit Stunden, für die es Krankengeld gibt, wird die Leistung je Ausfallstunde gerundet und auf beide
 * verteilt (Hinweise der Bundesagentur zum Antragsverfahren, Beispiel mit 8,07 € je Stunde); sonst ist sie der Unterschied der
 * beiden Tabellenwerte.
 */
export function kurzarbeitergeld(
  jahr: number,
  m: KurzarbeitMonat,
  { soll, gezahlt, mehrarbeit = 0 }: { soll: Cents; gezahlt: Cents; mehrarbeit?: Cents },
): KurzarbeitErgebnis | null {
  const ist = gezahlt + m.istZusatz;
  const [satzSoll, satzIst] = [rechnerischerLeistungssatz(jahr, soll, m), rechnerischerLeistungssatz(jahr, ist, m)];
  if (satzSoll === null || satzIst === null) return null;
  const gesamt = Math.max(satzSoll - satzIst, 0);
  const jeStunde = Math.round((gesamt * 100) / (m.ausfall + m.krank));
  const anteil = (stunden: number) => Math.round((jeStunde * stunden) / 100);
  return {
    soll,
    ist,
    satzSoll,
    satzIst,
    leistungssatz: m.leistungssatz,
    ...(m.ohneSteuer ? { ohneSteuer: true as const } : {}),
    fehlt: Math.max(soll - gezahlt + mehrarbeit, 0),
    sollStunden: m.sollStunden,
    ausfall: m.ausfall,
    krank: m.krank,
    ...(m.feiertag ? { feiertag: m.feiertag } : {}),
    jeStunde,
    kug: m.krank === 0 ? gesamt : anteil(m.ausfall),
    krankengeld: m.krank === 0 ? 0 : anteil(m.krank),
  };
}

/**
 * Feiertagslohn in Höhe des Kurzarbeitergeldes: Es wird erst gerechnet, als fiele auch der Feiertag aus, und davon der Anteil seiner
 * Stunden genommen (Haufe, Praxis-Beispiele Kurzarbeitergeld, Nr. 11). `voll` ist der volle Lohn für diese Stunden, im Ist enthalten.
 */
export function feiertagslohn(jahr: number, m: KurzarbeitMonat, { soll, ist, voll }: { soll: Cents; ist: Cents; voll: Cents }): Cents {
  const [satzSoll, satzIst] = [rechnerischerLeistungssatz(jahr, soll, m), rechnerischerLeistungssatz(jahr, ist - voll, m)];
  if (satzSoll === null || satzIst === null || !m.feiertag) return 0;
  return Math.round((Math.max(satzSoll - satzIst, 0) * m.feiertag) / (m.ausfall + m.krank + m.feiertag));
}
