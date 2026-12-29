import type { Cents } from "@haben/core";
import { encodeCp1252 } from "./datev-export.ts";

/*
 * Kontoumsätze im Format „ASCII-Weiterverarbeitungsdatei“ von DATEV (Dok.-Nr. 9226961, Stand 23.09.2026): je Umsatz eine Zeile mit 34 Feldern,
 * Semikolon, Zeilenende CRLF, alphanumerische Felder in Anführungszeichen, nach Buchungsdatum aufsteigend. Die Kanzlei liest sie im
 * elektronischen Bankbuchen ein und bucht die Umsätze selbst.
 */

export interface DatevKontoumsatz {
  /** JJJJ-MM-TT */
  buchungsdatum: string;
  valuta: string | null;
  betrag: Cents;
  waehrung: string;
  partner: string;
  partnerIban: string | null;
  zweck: string;
  /** Umsatzart der Bank, etwa „Lastschrift“ */
  buchungstext: string | null;
}

const FELD = 27;
const ZWECK_FELDER = 14;

/** Bankleitzahl aus einer deutschen (Stellen 5–12) oder österreichischen IBAN (Stellen 5–9); andere Länder haben hier keine */
export function blzAusIban(iban: string): string | null {
  const ohneLeer = iban.replaceAll(/\s/g, "").toUpperCase();
  if (/^DE\d{20}$/.test(ohneLeer)) return ohneLeer.slice(4, 12);
  return /^AT\d{18}$/.test(ohneLeer) ? ohneLeer.slice(4, 9) : null;
}

/** Feld A: ohne Steuerzeichen und Anführungszeichen, die das Feld beenden würden */
const text = (wert: string, laenge: number) =>
  `"${wert
    .replaceAll(/\p{Cc}+/gu, " ")
    .replaceAll('"', "'")
    .trim()
    .slice(0, laenge)}"`;

const tag = (datum: string | null) => datum?.split("-").reverse().join(".") ?? "";

/** Feld 7: zwei Nachkommastellen, „durch Punkt oder Komma getrennt“, Vorzeichen nur bei Minus nötig; DATEV nennt als Beispiel -20.00 */
const umsatz = (cents: Cents) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

/** Text auf Felder zu 27 Zeichen, an Wortgrenzen; passt er so nicht, ohne Rücksicht darauf, damit möglichst viel ankommt */
export function aufFelder(wert: string, anzahl: number): string[] {
  const glatt = wert.replaceAll(/[\p{Cc}\s]+/gu, " ").trim();
  const felder: string[] = [];
  for (const wort of glatt.split(" ")) {
    const letztes = felder.at(-1);
    if (letztes !== undefined && letztes.length + 1 + wort.length <= FELD) felder[felder.length - 1] = `${letztes} ${wort}`;
    else felder.push(...Array.from({ length: Math.ceil(wort.length / FELD) }, (_, i) => wort.slice(i * FELD, (i + 1) * FELD)));
  }
  const passend = felder.length <= anzahl ? felder : Array.from({ length: anzahl }, (_, i) => glatt.slice(i * FELD, (i + 1) * FELD));
  return Array.from({ length: anzahl }, (_, i) => passend[i] ?? "");
}

/** Die Datei eines Kontos mit seiner IBAN; `null`, wenn sich aus ihr keine Bankleitzahl ergibt (Feld 1 ist Pflicht) */
export function datevKontoumsaetze(iban: string, umsaetze: readonly DatevKontoumsatz[]): Uint8Array | null {
  const blz = blzAusIban(iban);
  if (!blz) return null;
  const konto = iban.replaceAll(/\s/g, "").toUpperCase();
  const zeilen = [...umsaetze]
    .sort((a, b) => a.buchungsdatum.localeCompare(b.buchungsdatum))
    .map((u) => {
      const [name1, name2] = aufFelder(u.partner, 2);
      const zweck = aufFelder(u.zweck, ZWECK_FELDER).map((z) => text(z, FELD));
      const partnerIban = u.partnerIban?.replaceAll(/\s/g, "").toUpperCase() ?? "";
      return [
        text(blz, 11),
        text(konto, 34),
        '""',
        "",
        tag(u.valuta),
        tag(u.buchungsdatum),
        umsatz(u.betrag),
        text(name1!, FELD),
        text(name2!, FELD),
        text(blzAusIban(partnerIban) ?? "", 11),
        text(partnerIban, 34),
        ...zweck.filter((_, i) => i < 4),
        '""',
        text(u.waehrung, 3),
        text(u.buchungstext ?? "", FELD),
        ...zweck.slice(4, 10),
        // Ursprungsbetrag, Äquivalenzbetrag und Gebühr mit ihrer Währung (Felder 25–30): Die Bankumsätze führen sie nicht getrennt
        "",
        '""',
        "",
        '""',
        "",
        '""',
        ...zweck.slice(10),
      ].join(";");
    });
  return encodeCp1252(zeilen.map((z) => `${z}\r\n`).join(""));
}
