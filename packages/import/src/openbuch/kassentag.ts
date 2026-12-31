import type { BareinnahmeAngabe, Cents } from "@haben/core";

/* Was der Leser der DSFinV-K (kassenabschluss.ts) und der der CSV-Tabelle (kassentabelle.ts) gemeinsam haben */

export interface Kassenabschluss {
  /** ID der Kasse aus dem Export, leer in einer Tabelle ohne Spalte */
  kasse: string;
  zNummer: number | null;
  datum: string;
  umsaetze: { steuer: BareinnahmeAngabe; betrag: Cents }[];
  /** Unbare Zahlungen je Zahlart, wie die Kasse sie nennt */
  karten: { zahlart: string; betrag: Cents }[];
  trinkgeld: Cents;
  trinkgeldAusgezahlt: boolean;
  privatentnahme: Cents;
  /** Warum sich der Tag nicht übernehmen lässt */
  probleme: string[];
  /** Was übrig bleibt und von Hand zu klären ist */
  hinweise: string[];
}

/** Angaben zur Kasse für die Mitteilung nach § 146a Abs. 4 AO */
export interface Kassengeraet {
  kasse: string;
  hersteller: string;
  modell: string;
  seriennummer: string;
  software: string;
  tse: string[];
}

export interface Kassendatei {
  art: "dsfinvk" | "tabelle";
  abschluesse: Kassenabschluss[];
  geraete: Kassengeraet[];
}

export class KassendateiError extends Error {}

export const zahl = (text: string | undefined): number => {
  const wert = (text ?? "").trim();
  if (wert === "") return 0;
  return /^-?(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(wert) ? Number(wert.replaceAll(".", "").replace(",", ".")) : Number.NaN;
};
/** Die Beträge haben bis zu fünf Nachkommastellen: erst summieren, dann auf Cent runden */
export const cent = (euro: number): Cents => Math.round(euro * 100 + Math.sign(euro) * 1e-6) + 0;

export const euro = (cents: Cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;

export function zNummer(text: string): number | null {
  const wert = Number(text);
  return Number.isInteger(wert) && wert >= 1 && wert <= 9_999_999 ? wert : null;
}

/** Gibt es den Tag im Kalender? */
export const istTag = (text: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

export function fertig(tag: Kassenabschluss): Kassenabschluss {
  return { ...tag, probleme: [...new Set(tag.probleme)], hinweise: [...new Set(tag.hinweise)] };
}

/**
 * Jeder Abschluss zählt einmal: Steht er in zwei Exporten gleich, bleibt einer. Unterscheiden sie sich, ist offen, welcher gilt,
 * und beide sind gesperrt. Ohne Z-Nummer lässt sich nicht sagen, ob zwei Zeilen desselben Tages dasselbe meinen.
 */
export function einmal(tage: readonly Kassenabschluss[]): Kassenabschluss[] {
  const gruppen = new Map<string, Kassenabschluss[]>();
  for (const tag of tage) {
    const k = JSON.stringify([tag.kasse, tag.zNummer ?? tag.datum]);
    gruppen.set(k, [...(gruppen.get(k) ?? []), tag]);
  }
  return [...gruppen.values()]
    .flatMap((gruppe) => {
      const [erster] = gruppe;
      const gleich = gruppe.every((tag) => JSON.stringify(tag) === JSON.stringify(erster));
      if (gruppe.length === 1 || (gleich && erster!.zNummer !== null)) return [erster!];
      const grund =
        erster!.zNummer === null
          ? "Der Tag steht zweimal in der Datei, ohne Z-Nummer. Trag die Nummern ein oder fass den Tag zusammen."
          : `Z ${erster!.zNummer} steht mit verschiedenen Angaben in der Datei. Klär an der Kasse, welche gelten.`;
      return [...new Map(gruppe.map((tag) => [tag.datum, tag])).values()].map((tag) => fertig({ ...tag, probleme: [grund, ...tag.probleme] }));
    })
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.kasse.localeCompare(b.kasse) || (a.zNummer ?? 0) - (b.zNummer ?? 0));
}
