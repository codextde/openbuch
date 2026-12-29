import type { Cents } from "../money.ts";
import { arbeitstageImZeitraum, monatsgrenzen } from "./kalender.ts";
import type { TeilmonatMethode } from "./typen.ts";

/*
 * Teilmonat: Eintritt oder Austritt mitten im Monat. Sozialversicherungstage sind die Kalendertage der Beschäftigung, höchstens
 * 30 (§ 223 Abs. 2 SGB V, § 123 SGB VI); die Lohnsteuer rechnet mit der Tagestabelle für die Kalendertage (R 39b.5 Abs. 2
 * Satz 3 und 4 LStR). Wie das Gehalt anteilig wird, regelt kein Gesetz; der Betrieb wählt eine Methode und bleibt dabei.
 */

export const TEILMONAT_METHODEN: Record<TeilmonatMethode, string> = {
  kalendertage: "Kalendertage: Gehalt durch die Tage des Monats",
  dreissigstel: "Dreißigstel: Gehalt durch 30, höchstens 30 Tage",
  arbeitstage: "Arbeitstage: Gehalt durch die Arbeitstage des Monats",
};

export interface Abrechnungszeitraum {
  /** Kalendertage der Beschäftigung im Monat */
  tage: number;
  /** Sozialversicherungstage, im ganzen Monat 30; 0 nach dem Austritt */
  svTage: number;
  teilmonat: boolean;
  von: string;
  bis: string;
}

const tag = (iso: string) => Number(iso.slice(8, 10));

/** Zeitraum der Beschäftigung im Monat; null, wenn sie vor oder nach ihm liegt */
export function abrechnungszeitraum(jahr: number, monat: number, eintritt: string, austritt: string | null): Abrechnungszeitraum | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  if (eintritt > letzter || (austritt !== null && austritt < erster)) return null;
  const von = eintritt > erster ? eintritt : erster;
  const bis = austritt !== null && austritt < letzter ? austritt : letzter;
  const teilmonat = von !== erster || bis !== letzter;
  const tage = tag(bis) - tag(von) + 1;
  return { tage, svTage: teilmonat ? Math.min(tage, 30) : 30, teilmonat, von, bis };
}

/** Anteiliges Gehalt; null, wenn für die Arbeitstage die Arbeitszeit je Wochentag fehlt */
export function anteiligesGehalt(
  gehalt: Cents,
  z: Abrechnungszeitraum,
  jahr: number,
  monat: number,
  methode: TeilmonatMethode,
  arbeitszeit: readonly number[],
): Cents | null {
  if (!z.teilmonat) return gehalt;
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  if (methode === "dreissigstel") return Math.round((gehalt * z.svTage) / 30);
  if (methode === "kalendertage") return Math.round((gehalt * z.tage) / tag(letzter));
  const alle = arbeitstageImZeitraum(erster, letzter, arbeitszeit);
  return alle === 0 ? null : Math.round((gehalt * arbeitstageImZeitraum(z.von, z.bis, arbeitszeit)) / alle);
}

/** Tagesbetrag eines Freibetrags: ein Dreißigstel, auf den nächsten durch 5 teilbaren Centbetrag aufgerundet (R 39a.1 Abs. 7 LStR) */
export const tagesfreibetrag = (monatlich: Cents): Cents => Math.ceil(monatlich / 30 / 5) * 5;
