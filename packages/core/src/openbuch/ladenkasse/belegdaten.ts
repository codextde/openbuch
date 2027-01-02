import type { Cents } from "../../money.ts";
import { KASSEN_STEUERN, type KassenSteuer } from "./steuern.ts";

/*
 * Was die TSE signiert und was im QR-Code des Belegs steht, Zeichen für Zeichen nach DSFinV-K 2.4, Anhang I. Die
 * Beispiele von dort sind die Erwartungswerte in belegdaten.test.ts.
 */

export const TSE_VORGANGSART = "Kassenbeleg-V1";

/** Letzter Tag, an dem Kassen nach „Kassenbeleg-V1“ aufzeichnen; danach gilt nur noch DSFinV-K 3.0 */
export const KASSENBELEG_V1_BIS = "2028-12-31";

/** Arten von Vorgängen, die diese Kasse aufzeichnet (DSFinV-K, Anhang B) */
export type KassenVorgangstyp = "Beleg" | "AVBelegabbruch";

export type KassenZahlart = "Bar" | "Unbar";

export interface KassenZahlbetrag {
  art: KassenZahlart;
  betrag: Cents;
}

/** −10000 → „-100.00“: Punkt, immer zwei Stellen, keine Tausenderpunkte */
export function tseBetrag(cents: Cents): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError(`Kein ganzer Centbetrag: ${cents}`);
  const betrag = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(betrag / 100)}.${String(betrag % 100).padStart(2, "0")}`;
}

/** Bruttobeträge in den fünf Feldern des Datensatzes */
export function tseSteuerfelder(steuern: readonly { steuer: KassenSteuer; brutto: Cents }[]): [Cents, Cents, Cents, Cents, Cents] {
  const feld = (nummer: number) => steuern.filter((s) => KASSEN_STEUERN[s.steuer].feld === nummer).reduce((summe, s) => summe + s.brutto, 0);
  return [feld(0), feld(1), 0, 0, feld(4)];
}

/** Datensatz zum Ende eines Vorgangs: `Beleg^19 %_7 %_§ 24 Nr. 3_§ 24 Nr. 1_0 %^Betrag:Bar_Betrag:Unbar` */
export function tseVorgangsdaten(
  typ: KassenVorgangstyp,
  steuern: readonly { steuer: KassenSteuer; brutto: Cents }[],
  zahlungen: readonly KassenZahlbetrag[],
): string {
  const zahlung = (["Bar", "Unbar"] as const)
    .map((art) => ({ art, betrag: zahlungen.filter((z) => z.art === art).reduce((summe, z) => summe + z.betrag, 0) }))
    .filter((z) => z.betrag !== 0)
    .map((z) => `${tseBetrag(z.betrag)}:${z.art}`);
  return [typ, tseSteuerfelder(steuern).map(tseBetrag).join("_"), zahlung.join("_")].join("^");
}

/** Ein Vorgang, aus dem nichts wurde: keine Beträge, keine Zahlung */
export const TSE_ABBRUCH_DATEN = tseVorgangsdaten("AVBelegabbruch", [], []);

/** Warum die Kasse an diesem Tag nicht mehr nach „Kassenbeleg-V1“ signieren darf; null, solange es gilt */
export function kassenbelegV1Problem(tag: string): string | null {
  if (tag <= KASSENBELEG_V1_BIS) return null;
  return "Seit dem 01.01.2029 verlangt das Finanzamt ein neues Format der Kassenbelege (DSFinV-K 3.0). Diese Fassung von OpenBuch kann es noch nicht und verkauft deshalb nicht mehr. Aktualisiere OpenBuch.";
}

export interface TseSignatur {
  /** Seriennummer der Kasse, unter der die TSE sie kennt */
  kasse: string;
  vorgangsdaten: string;
  transaktion: number;
  zaehler: number;
  /** Zeiten der TSE, unverändert */
  start: string;
  ende: string;
  algorithmus: string;
  zeitformat: string;
  /** Base64 */
  signatur: string;
  schluessel: string;
}

/** `2027-01-04T09:30:12.000Z`, die Schreibweise des QR-Codes */
export const tseZeit = (zeit: string | Date): string => new Date(zeit).toISOString();

/** Inhalt des QR-Codes für einen signierten Beleg */
export const tseQrText = (s: TseSignatur): string =>
  [
    "V0",
    s.kasse,
    TSE_VORGANGSART,
    s.vorgangsdaten,
    s.transaktion,
    s.zaehler,
    tseZeit(s.start),
    tseZeit(s.ende),
    s.algorithmus,
    s.zeitformat,
    s.signatur,
    s.schluessel,
  ].join(";");
