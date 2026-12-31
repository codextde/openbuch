import { zmEuro, type ZmZeile } from "../zm.ts";

/** Höchstens so viele Meldezeilen nimmt der Import an */
export const ZM_PORTAL_MAX = 1000;

/**
 * Meldezeilen für den CSV-Import des Formulars „Zusammenfassende Meldung“ in Mein ELSTER und im BZStOnline-Portal
 * (Benutzeranleitung CSV-Format der Import-Datei ZM, Stand 03.11.2015): Zeile mit der Version, Kopfzeile, je Zeile
 * Länderkennzeichen, USt-IdNr. ohne Land, volle Euro und L, S oder D.
 */
export function zmPortaldatei(zeilen: readonly ZmZeile[]): string {
  return [
    "#v1.1",
    "Laenderkennzeichen,USt-IdNr.,Betrag(EUR),Art der Leistung",
    ...zeilen.map((z) => [z.ustId.slice(0, 2), z.ustId.slice(2), zmEuro(z.betrag), z.art].join(",")),
  ]
    .map((zeile) => `${zeile}\r\n`)
    .join("");
}
