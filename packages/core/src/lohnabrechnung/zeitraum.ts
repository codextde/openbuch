import type { Cents } from "../money.ts";
import { type Fehlzeit, monatstage } from "./fehlzeiten.ts";
import { arbeitstageImZeitraum, monatsgrenzen } from "./kalender.ts";
import type { LohnabrechnungEingabe, TeilmonatMethode } from "./typen.ts";

/*
 * Teilmonat: Eintritt oder Austritt mitten im Monat. Sozialversicherungstage sind die Kalendertage der Beschäftigung, höchstens
 * 30 (§ 223 Abs. 2 SGB V, § 123 SGB VI); die Lohnsteuer rechnet mit der Tagestabelle für die Kalendertage (R 39b.5 Abs. 2
 * Satz 3 und 4 LStR). Fällt der Lohn nur weg, etwa wegen Krankengeld, bleibt es bei der Monatstabelle, denn das Dienstverhältnis
 * besteht weiter (Satz 3). Wie das Gehalt anteilig wird, regelt kein Gesetz; der Betrieb wählt eine Methode und bleibt dabei.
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
  /** Tage für die Grenzen des laufenden Lohns, siehe `monatstage` */
  lohntage: number;
  /** Zeiten mit Lohn; leer nach dem Austritt und in einem Monat ganz ohne */
  lohnzeiten: { von: string; bis: string }[];
  teilmonat: boolean;
  von: string;
  bis: string;
}

const tag = (iso: string) => Number(iso.slice(8, 10));

/** Zeitraum der Beschäftigung im Monat; null, wenn sie vor oder nach ihm liegt */
export function abrechnungszeitraum(
  jahr: number,
  monat: number,
  eintritt: string,
  austritt: string | null,
  fehlzeiten: readonly Fehlzeit[] = [],
): Abrechnungszeitraum | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  if (eintritt > letzter || (austritt !== null && austritt < erster)) return null;
  const von = eintritt > erster ? eintritt : erster;
  const bis = austritt !== null && austritt < letzter ? austritt : letzter;
  const teilmonat = von !== erster || bis !== letzter;
  const tage = tag(bis) - tag(von) + 1;
  return { tage, ...monatstage(von, bis, fehlzeiten), teilmonat, von, bis };
}

/** Gehalt für die Zeiten mit Lohn; null, wenn für die Arbeitstage die Arbeitszeit je Wochentag fehlt */
export function anteiligesGehalt(
  gehalt: Cents,
  z: Pick<Abrechnungszeitraum, "lohnzeiten">,
  jahr: number,
  monat: number,
  methode: TeilmonatMethode,
  arbeitszeit: readonly number[],
): Cents | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const summe = (f: (zeit: { von: string; bis: string }) => number) => z.lohnzeiten.reduce((s, zeit) => s + f(zeit), 0);
  const tage = summe(({ von, bis }) => tag(bis) - tag(von) + 1);
  if (tage === tag(letzter)) return gehalt;
  if (methode === "dreissigstel") return Math.round((gehalt * Math.min(tage, 30)) / 30);
  if (methode === "kalendertage") return Math.round((gehalt * tage) / tag(letzter));
  const alle = arbeitstageImZeitraum(erster, letzter, arbeitszeit);
  return alle === 0 ? null : Math.round((gehalt * summe(({ von, bis }) => arbeitstageImZeitraum(von, bis, arbeitszeit))) / alle);
}

/** Gehalt laut Vertrag für die Tage mit Lohn; null wie `anteiligesGehalt` */
export function gehaltImZeitraum(e: LohnabrechnungEingabe, z: Pick<Abrechnungszeitraum, "lohnzeiten">): Cents | null {
  const { methode, arbeitszeit } = e.teilmonat ?? { methode: "kalendertage", arbeitszeit: [] };
  return anteiligesGehalt(e.stammdaten.monatsgehalt, z, e.jahr, e.monat, methode, arbeitszeit);
}

/** Tagesbetrag eines Freibetrags: ein Dreißigstel, auf den nächsten durch 5 teilbaren Centbetrag aufgerundet (R 39a.1 Abs. 7 LStR) */
export const tagesfreibetrag = (monatlich: Cents): Cents => Math.ceil(monatlich / 30 / 5) * 5;
