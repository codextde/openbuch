import type { Cents } from "@haben/core";

/*
 * Strom für ein Betriebsauto, zu Hause geladen: Menge mal Preis. Die Monatspauschalen des BMF-Schreibens vom 29.09.2020 gelten
 * seit 2026 nicht mehr (BMF-Schreiben vom 11.11.2025); es zählt die gemessene Menge mit dem Preis aus dem Stromvertrag.
 */

export interface LadestromEingabe {
  zaehlerAnfang: string;
  zaehlerEnde: string;
  kwh: string;
  centJeKwh: string;
}

/** Deutsche Dezimalzahl als ganze Zahl der letzten Stelle, „12,5“ mit 3 Stellen ergibt 12500; null, wenn es keine ist */
function festkomma(text: string, stellen: number): number | null {
  const treffer = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(text.trim());
  if (!treffer) return null;
  const [, ganz, rest = ""] = treffer;
  if (rest.length > stellen) return null;
  const wert = Number(ganz!.replaceAll(".", "") + rest.padEnd(stellen, "0"));
  return Number.isSafeInteger(wert) ? wert : null;
}

export interface Ladestrom {
  /** Wattstunden */
  menge: number;
  /** Zehntausendstel Cent je kWh */
  preis: number;
  betrag: Cents;
}

/** Die Menge steht im Feld oder folgt aus zwei Zählerständen; null, solange etwas fehlt oder null ergibt */
export function ladestrom({ zaehlerAnfang, zaehlerEnde, kwh, centJeKwh }: LadestromEingabe): Ladestrom | null {
  const [anfang, ende] = [festkomma(zaehlerAnfang, 3), festkomma(zaehlerEnde, 3)];
  const menge = kwh.trim() ? festkomma(kwh, 3) : anfang !== null && ende !== null ? ende - anfang : null;
  const preis = festkomma(centJeKwh, 4);
  if (menge === null || preis === null || menge <= 0 || preis <= 0) return null;
  // Wh × 1/10.000 ct je kWh: durch 1.000 und 10.000, kaufmännisch gerundet
  const betrag = Number((BigInt(menge) * BigInt(preis) + 5_000_000n) / 10_000_000n);
  return betrag > 0 ? { menge, preis, betrag } : null;
}

const zahl = (wert: number, teiler: number, stellen: number) => (wert / teiler).toLocaleString("de-DE", { maximumFractionDigits: stellen });

export const ladestromText = ({ zaehlerAnfang, zaehlerEnde, kwh }: LadestromEingabe, { menge, preis }: Ladestrom) => ({
  zaehler: !kwh.trim() && zaehlerAnfang && zaehlerEnde ? `${zaehlerAnfang} bis ${zaehlerEnde} kWh` : "",
  menge: `${zahl(menge, 1000, 3)} kWh`,
  preis: `${zahl(preis, 10_000, 4)} ct`,
});
