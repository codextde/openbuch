import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "../money.ts";
import { verpflegungSaetze } from "../pauschalen.ts";
import { kalenderjahr } from "../wirtschaftsjahr.ts";

/*
 * Frühstück auf der Hotelrechnung des Inhabers. Seine Mahlzeiten auf Reisen sind mit der Verpflegungspauschale abgegolten, die Kosten
 * mindern den Gewinn nicht (§ 4 Abs. 5 Satz 1 Nr. 5 EStG). Die Vorsteuer darauf bleibt abziehbar: § 15 Abs. 1a UStG nennt Nr. 5 nicht.
 *
 * Steht das Frühstück nicht einzeln auf der Rechnung, kürzt es den Gesamtpreis um 20 % der vollen Verpflegungspauschale, im Inland 5,60 €
 * (BMF v. 23.12.2014, BStBl I 2015 S. 26, Rn. 11).
 */

/** Steuersatz des Frühstücks: „geteilt“ sind Speisen zu 7 % und Getränke zu 19 % */
export type Fruehstuecksteuer = "geteilt" | 1900 | 700;

/** Restaurant- und Verpflegungsleistungen zu 7 %: 1.7.2020 bis 31.12.2023 und ab 1.1.2026 (§ 12 Abs. 2 Nr. 15 UStG) */
export const fruehstuecksteuer = (datum: string): Fruehstuecksteuer =>
  (datum >= "2020-07-01" && datum <= "2023-12-31") || datum >= "2026-01-01" ? "geteilt" : 1900;

/** Pauschaler Anteil der Getränke am Gesamtpreis eines Frühstücks (UStAE 10.1 Abs. 12) */
const GETRAENKE_PROZENT = 30;

export interface Fruehstuecksanteil {
  taxRate: BasisPoints;
  brutto: Cents;
}

/** Bruttobetrag des Frühstücks je Steuersatz */
export function fruehstueckJeSatz(brutto: Cents, steuer: Fruehstuecksteuer): Fruehstuecksanteil[] {
  if (steuer !== "geteilt") return [{ taxRate: steuer, brutto }];
  const getraenke = roundHalfAwayFromZero((brutto * GETRAENKE_PROZENT) / 100);
  return [
    { taxRate: 700, brutto: brutto - getraenke },
    { taxRate: 1900, brutto: getraenke },
  ];
}

/** Kürzung je Frühstück, das im Zimmerpreis steckt, im Inland */
export const fruehstueckImZimmerpreis = (datum: string): Cents => roundHalfAwayFromZero(verpflegungSaetze(kalenderjahr(datum)).gross / 5);
