import { istStundenlohn, type Lohnposten, mitFreigrenzen } from "./lohnarten.ts";
import type { Cents } from "./money.ts";

/* Wiederkehrende Bezüge und Abzüge (docs/lohn-bezuege.md) */

export const LOHN_INTERVALLE = {
  einmal: { label: "Nur in diesem Monat", monate: 0 },
  monatlich: { label: "Jeden Monat", monate: 1 },
  vierteljaehrlich: { label: "Alle drei Monate", monate: 3 },
  halbjaehrlich: { label: "Alle sechs Monate", monate: 6 },
  jaehrlich: { label: "Jedes Jahr", monate: 12 },
} as const;
export type LohnIntervall = keyof typeof LOHN_INTERVALLE;

const monatsnummer = (monat: string) => Number(monat.slice(0, 4)) * 12 + Number(monat.slice(5, 7)) - 1;

/** Ob eine Eingabe im Monat zählt; Monate als JJJJ-MM */
export function zaehltIm(a: { von: string; bis: string | null; intervall: LohnIntervall }, monat: string): boolean {
  const abstand = monatsnummer(monat) - monatsnummer(a.von);
  if (abstand < 0 || (a.bis !== null && monat > a.bis)) return false;
  const schritt = LOHN_INTERVALLE[a.intervall].monate;
  return schritt === 0 ? abstand === 0 : abstand % schritt === 0;
}

/**
 * Was wiederkehrende Eingaben zum regelmäßigen Entgelt beitragen, laufend je Monat und einmalig im Jahr. Eine Zahlung, die in
 * den nächsten zwölf Monaten zum ersten Mal ansteht, zählt schon mit: Es kommt darauf an, was mit hinreichender Sicherheit
 * mindestens einmal im Jahr zu erwarten ist (Geringfügigkeits-Richtlinien 2.2.1.1). Der Stundenlohn steckt im üblichen Monatslohn.
 */
export function regelmaessigeBezuege(
  eingaben: readonly { posten: Lohnposten; von: string; bis: string | null; intervall: LohnIntervall }[],
  monat: string,
): { monatlich: Cents; imJahr: Cents; steuerMonatlich: Cents } {
  const imJahr = (trifftZu: (p: Lohnposten) => boolean, nurAb = false) =>
    eingaben
      .filter((a) => a.intervall !== "einmal" && !istStundenlohn(a.posten.lohnart) && (a.bis === null || a.bis >= monat))
      .filter((a) => monatsnummer(a.von) - monatsnummer(monat) < (nurAb ? 1 : 12))
      .flatMap((a) => mitFreigrenzen([a.posten]).posten.map((posten) => ({ posten, mal: 12 / LOHN_INTERVALLE[a.intervall].monate })))
      .filter(({ posten }) => posten.betrag > 0 && trifftZu(posten))
      .reduce((s, { posten, mal }) => s + posten.betrag * mal, 0);
  return {
    monatlich: Math.round(imJahr((p) => p.sv === "laufend") / 12),
    imJahr: imJahr((p) => p.sv === "einmalig"),
    steuerMonatlich: Math.round(imJahr((p) => p.steuer === "laufend", true) / 12),
  };
}
