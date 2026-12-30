import { toCsv } from "./money.ts";

/*
 * Eine Auswertung als Tabelle, unabhängig vom Format: Die Seite stellt sie zusammen, daraus werden CSV (`berichtCsv`) und
 * PDF (@haben/dokumente, bericht.ts) mit denselben Zeilen. Zahlen sind Centbeträge.
 */

export type BerichtZelle = string | number | null;

export interface BerichtSpalte {
  titel: string;
  /** Beträge und Zahlen stehen rechts */
  rechts?: boolean;
  /** Breite im PDF, etwa „9em“; ohne sie teilen sich die Spalten den Rest */
  breite?: `${number}em`;
}

export interface BerichtZeile {
  zellen: BerichtZelle[];
  /** `gruppe` und `summe` heben sich ab, `unter` steht eingerückt unter der Zeile davor */
  art?: "gruppe" | "summe" | "unter";
}

export interface BerichtTabelle {
  titel?: string;
  spalten: BerichtSpalte[];
  zeilen: BerichtZeile[];
  /** Satz statt der Tabelle, wenn sie keine Zeilen hat */
  leer?: string;
}

export interface Bericht {
  titel: string;
  firma: string;
  /** Angaben über der Tabelle, etwa Zeitraum und Stand */
  kopf: [string, string][];
  tabellen: BerichtTabelle[];
  hinweise: string[];
  /** Quer auf A4, wenn die Spalten sonst nicht passen */
  quer: boolean;
  /** Felder zum Unterschreiben am Ende des PDF */
  unterschriften?: string[];
}

const zelle = (z: BerichtZelle) => z ?? "";

/** Kopf, Tabellen und Hinweise untereinander, je Tabelle durch eine leere Zeile getrennt */
export function berichtCsv({ titel, firma, kopf, tabellen, hinweise }: Bericht): string {
  return toCsv([
    [titel],
    ...(firma ? [["Firma", firma]] : []),
    ...kopf,
    ...tabellen.flatMap((t) => [
      [],
      ...(t.titel ? [[t.titel]] : []),
      ...(t.zeilen.length === 0 && t.leer ? [[t.leer]] : [t.spalten.map((s) => s.titel), ...t.zeilen.map((z) => z.zellen.map(zelle))]),
    ]),
    ...(hinweise.length > 0 ? [[], ...hinweise.map((h) => [h])] : []),
  ]);
}
