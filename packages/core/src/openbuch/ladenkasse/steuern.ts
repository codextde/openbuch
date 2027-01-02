import type { BareinnahmeAngabe } from "../../bareinnahme.ts";
import { type BasisPoints, type Cents, taxIncluded } from "../../money.ts";

/*
 * Steuer an der Ladenkasse: Schlüssel der DSFinV-K 2.4 (Anlage 2) und der Platz im Datensatz der TSE. Der Datensatz kennt
 * fünf Felder: allgemeiner Satz, ermäßigter Satz, § 24 Abs. 1 Nr. 3, § 24 Abs. 1 Nr. 1 UStG und 0 %.
 */

interface KassenSteuerAngabe {
  schluessel: 1 | 2 | 5 | 6 | 8;
  satz: BasisPoints;
  /** Feld im Datensatz der TSE, von 0 an gezählt */
  feld: 0 | 1 | 4;
  /** Kennbuchstabe auf dem Beleg */
  zeichen: string;
  label: string;
  /** Beschreibung in der DSFinV-K (vat.csv), wie in Anlage 2 */
  beschreibung: string;
}

export const KASSEN_STEUERN = {
  voll: { schluessel: 1, satz: 1900, feld: 0, zeichen: "A", label: "19 %", beschreibung: "Allgemeiner Steuersatz (§ 12 Abs. 1 UStG)" },
  ermaessigt: { schluessel: 2, satz: 700, feld: 1, zeichen: "B", label: "7 %", beschreibung: "Ermäßigter Steuersatz (§ 12 Abs. 2 UStG)" },
  nullsatz: { schluessel: 8, satz: 0, feld: 4, zeichen: "C", label: "0 % (§ 12 Abs. 3 UStG)", beschreibung: "Umsatzsteuer 0 % (§ 12 Abs. 3 UStG)" },
  steuerfrei: { schluessel: 6, satz: 0, feld: 4, zeichen: "D", label: "steuerfrei (§ 4 UStG)", beschreibung: "Umsatzsteuerfrei" },
  kleinunternehmer: { schluessel: 6, satz: 0, feld: 4, zeichen: "D", label: "steuerfrei (§ 19 UStG)", beschreibung: "Umsatzsteuerfrei" },
  nicht_steuerbar: { schluessel: 5, satz: 0, feld: 4, zeichen: "", label: "ohne Umsatzsteuer", beschreibung: "Nicht steuerbar" },
} as const satisfies Record<string, KassenSteuerAngabe>;

export type KassenSteuer = keyof typeof KASSEN_STEUERN;
export const KASSEN_STEUER_KEYS = Object.keys(KASSEN_STEUERN) as [KassenSteuer, ...KassenSteuer[]];

/** Behandlungen, mit denen sich an der Kasse verkaufen lässt; „nicht steuerbar“ gibt es nur für Bewegungen von Geld */
export type VerkaufsSteuer = Exclude<KassenSteuer, "nicht_steuerbar">;

/** Was ein Verkauf an Steuer haben darf: Kleinunternehmer verkaufen ohne Umsatzsteuer, alle anderen mit Satz oder steuerfrei */
export const verkaufsSteuern = (kleinunternehmer: boolean): VerkaufsSteuer[] =>
  kleinunternehmer ? ["kleinunternehmer"] : ["voll", "ermaessigt", "nullsatz", "steuerfrei"];

/** Was 0 % bei einem Artikel heißt: Nullsteuersatz (§ 12 Abs. 3 UStG) oder Steuerbefreiung (§ 4 UStG) */
export const NULLSTEUER = ["nullsatz", "steuerfrei"] as const satisfies readonly VerkaufsSteuer[];
export type Nullsteuer = (typeof NULLSTEUER)[number];

/** Steuer eines Artikels an der Kasse; null bei einem Satz, den die Kasse nicht kennt, und bei 0 % ohne Angabe, was es heißt */
export function kassenSteuerFuer(satz: BasisPoints, nullsteuer: Nullsteuer | null, kleinunternehmer: boolean): VerkaufsSteuer | null {
  if (kleinunternehmer) return "kleinunternehmer";
  return satz === 1900 ? "voll" : satz === 700 ? "ermaessigt" : satz === 0 ? nullsteuer : null;
}

/** Dieselbe Steuer, wie das Kassenbuch sie bucht */
export const KASSENBUCH_STEUER: Record<VerkaufsSteuer, BareinnahmeAngabe> = {
  voll: { behandlung: "regulaer", steuersatz: 1900 },
  ermaessigt: { behandlung: "regulaer", steuersatz: 700 },
  nullsatz: { behandlung: "regulaer", steuersatz: 0 },
  steuerfrei: { behandlung: "steuerfrei", steuersatz: 0 },
  kleinunternehmer: { behandlung: "kleinunternehmer", steuersatz: 0 },
};

export interface KassenSteuerSumme {
  steuer: KassenSteuer;
  brutto: Cents;
  netto: Cents;
  ust: Cents;
}

/** Summen je Steuer, in der Reihenfolge von KASSEN_STEUERN; die Steuer rechnet der ganze Beleg, nicht die einzelne Zeile */
export function kassenSteuerSummen(posten: readonly { steuer: KassenSteuer; betrag: Cents }[]): KassenSteuerSumme[] {
  return KASSEN_STEUER_KEYS.flatMap((steuer) => {
    const zeilen = posten.filter((p) => p.steuer === steuer);
    if (zeilen.length === 0) return [];
    const brutto = zeilen.reduce((summe, zeile) => summe + zeile.betrag, 0);
    const ust = taxIncluded(brutto, KASSEN_STEUERN[steuer].satz);
    return [{ steuer, brutto, netto: brutto - ust, ust }];
  });
}
