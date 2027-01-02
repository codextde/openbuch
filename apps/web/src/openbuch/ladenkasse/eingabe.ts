import { type Cents, parseEuro } from "@haben/core";

/* Was die Kassiererin tippt oder der Scanner schickt: Artikelnummer, Strichcode, Menge davor, oder ein Betrag */

export interface Artikelangabe {
  id: string;
  nummer: string;
  gtin: string;
  text: string;
}

export type Kasseneingabe =
  | { art: "leer" }
  /** Nur „6*“: Die Menge gilt für den nächsten Artikel */
  | { art: "menge"; menge: number }
  | { art: "betrag"; menge: number; betrag: Cents }
  | { art: "suche"; menge: number; text: string };

const MENGE = /^(\d{1,4})\s*[*×x]\s*(.*)$/i;
/** „4,50“ oder „12“ mit Komma oder Eurozeichen; eine Zahl ohne beides kann eine Artikelnummer sein */
const BETRAG = /^\d{1,6},\d{2}\s*€?$|^\d{1,6}\s*€$/;

export function leseEingabe(eingabe: string): Kasseneingabe {
  const text = eingabe.trim();
  if (!text) return { art: "leer" };
  const [, anzahl, rest] = MENGE.exec(text) ?? [];
  const menge = Number(anzahl ?? 1);
  const was = anzahl === undefined ? text : rest!.trim();
  if (menge < 1) return { art: "suche", menge: 1, text };
  if (!was) return { art: "menge", menge };
  const betrag = BETRAG.test(was) ? parseEuro(was.replace("€", "").trim()) : null;
  return betrag ? { art: "betrag", menge, betrag } : { art: "suche", menge, text: was };
}

const normal = (text: string) => text.toLocaleLowerCase("de").normalize("NFD").replace(/\p{M}/gu, "");
const ohneNullen = (code: string) => code.replace(/\s/g, "").replace(/^0+/, "");

/** Der eine Artikel zu einem Strichcode oder einer Artikelnummer; null, wenn keiner oder mehrere passen */
export function artikelZuCode<A extends Artikelangabe>(artikel: readonly A[], code: string): A | null {
  const nachGtin = /^\d{7,14}$/.test(code.trim()) ? artikel.filter((a) => a.gtin && ohneNullen(a.gtin) === ohneNullen(code)) : [];
  const treffer = nachGtin.length > 0 ? nachGtin : artikel.filter((a) => a.nummer !== "" && a.nummer === code.trim());
  return treffer.length === 1 ? treffer[0]! : null;
}

/** Artikel, in denen jedes Wort vorkommt; was mit der Eingabe anfängt, steht vorn */
export function sucheArtikel<A extends Artikelangabe>(artikel: readonly A[], text: string, hoechstens: number): A[] {
  const woerter = normal(text).split(/\s+/).filter(Boolean);
  if (woerter.length === 0) return [];
  const passt = artikel.filter((a) => {
    const alles = normal(`${a.text} ${a.nummer} ${a.gtin}`);
    return woerter.every((wort) => alles.includes(wort));
  });
  const vorn = (a: A) => (normal(a.text).startsWith(woerter[0]!) || normal(a.nummer).startsWith(woerter[0]!) ? 0 : 1);
  return passt.toSorted((a, b) => vorn(a) - vorn(b)).slice(0, hoechstens);
}

const SCHEINE: readonly Cents[] = [5_00, 10_00, 20_00, 50_00, 100_00, 200_00];

/** Beträge, die Kunden für diese Summe meistens geben: auf volle 5 und 10 € aufgerundet und die nächsten Scheine */
export function gegebenVorschlaege(summe: Cents): Cents[] {
  const volle = [5_00, 10_00].map((stufe) => Math.ceil(summe / stufe) * stufe);
  const scheine = SCHEINE.filter((schein) => schein > summe);
  const betraege = [...new Set([...volle, ...scheine])].filter((betrag) => betrag > summe).toSorted((a, b) => a - b);
  return betraege.filter((_, i) => i < 4);
}
