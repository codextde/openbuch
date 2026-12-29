// Zeilen aus einer Tabellenkalkulation als Positionen lesen (MehrerePositionen.tsx)
import { convertUnitPrice, parseQuantity, parseUnitPrice, type PriceMode, unitPriceText } from "@haben/core";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { sameEntry } from "../../lib/combobox.ts";

export type Spalte = "nummer" | "bezeichnung" | "text" | "menge" | "einheit" | "preis" | "steuer" | "ohne";

export interface GeleseneZeile {
  itemNumber: string;
  description: string;
  detail: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  taxRate: 1900 | 700 | 0 | null;
  /** Preisart der Tabelle, wenn unitPrice daraus in die des Belegs umgerechnet ist */
  umgerechnetAus: PriceMode | null;
  /** Artikel aus dem Katalog mit dieser Nummer, sonst mit dieser Bezeichnung */
  article: ArticleOption | null;
}

/** Preisart des Belegs (null = ohne Umsatzsteuer) und der Satz für Zeilen, die keinen nennen */
export interface Belegpreise {
  mode: PriceMode | null;
  taxRate: number;
}

/** Kopie aus einer Tabelle: Tab zwischen den Zellen; eine Zelle mit Umbruch oder Tab steht in Anführungszeichen, wie Excel, Numbers und LibreOffice sie kopieren */
export function tabellenzellen(text: string): string[][] {
  const zeilen: string[][] = [];
  const muster = /[\t\n](?:"((?:[^"]|"")*)"(?=\t|\n|$)|([^\t\n]*))/g;
  const eingabe = `\n${text.replace(/\r\n?/g, "\n")}`;
  for (const treffer of eingabe.matchAll(muster)) {
    const zelle = (treffer[1]?.replaceAll('""', '"') ?? treffer[2] ?? "").trim();
    if (treffer[0].startsWith("\t")) zeilen.at(-1)!.push(zelle);
    else zeilen.push([zelle]);
  }
  return zeilen.filter((zeile) => zeile.some((zelle) => zelle !== ""));
}

/** Mehrere Zeilen mit mindestens einer Spaltengrenze: Dann ist das Eingefügte eine Tabelle und kein Text für ein Feld */
export const istTabelle = (text: string) => {
  const zellen = tabellenzellen(text);
  return zellen.length > 1 && zellen.some((zeile) => zeile.length > 1);
};

const KOPF: readonly [Exclude<Spalte, "ohne">, RegExp][] = [
  ["nummer", /^(art(ikel)?[.\s-]*(nr|nummer)\.?|sku|nummer|nr\.?)$/i],
  ["bezeichnung", /^(bezeichnung|artikel|leistung|name|titel|produkt)$/i],
  ["text", /^(beschreibung|text|langtext|details?)$/i],
  ["menge", /^(menge|anzahl|stückzahl)$/i],
  ["einheit", /^(einheit|me)$/i],
  ["preis", /^((einzel|stück|netto|brutto|verkaufs)?preis( netto| brutto)?|ep|preis je einheit)( \(?(€|eur)\)?)?$/i],
  ["steuer", /^(ust|mwst|umsatzsteuer|mehrwertsteuer|steuer(satz)?)\.?( \(?%\)?)?$/i],
];

/** „Bruttopreis“ und „Einzelpreis netto“ nennen ihre Preisart, „Einzelpreis“ meint die des Belegs */
const preisartAus = (kopf: string): PriceMode | null => (/brutto/i.test(kopf) ? "brutto" : /netto/i.test(kopf) ? "netto" : null);

/** Preis der Tabelle in der Preisart des Belegs; Unlesbares bleibt stehen, damit der Editor es am Feld meldet */
function preisImBeleg(preis: string, from: PriceMode | null, to: PriceMode | null, taxRate: number): Pick<GeleseneZeile, "unitPrice" | "umgerechnetAus"> {
  const gelesen = from && to && from !== to ? parseUnitPrice(preis) : null;
  if (!gelesen) return { unitPrice: preis, umgerechnetAus: null };
  return { unitPrice: unitPriceText(convertUnitPrice(gelesen, taxRate, from!, to!)), umgerechnetAus: from };
}

/** Spalten aus einer Kopfzeile; null, wenn die erste Zeile keine ist */
function ausKopf(erste: readonly string[]): Spalte[] | null {
  const spalten = erste.map((zelle) => KOPF.find(([, muster]) => muster.test(zelle))?.[0] ?? "ohne");
  // Ohne eigene Bezeichnung ist die Beschreibung eine
  const benannt = spalten.includes("bezeichnung") ? spalten : spalten.map((s) => (s === "text" ? "bezeichnung" : s));
  return benannt.filter((s) => s !== "ohne").length > 1 && benannt.includes("bezeichnung") ? benannt : null;
}

const zahl = (zelle: string) => zelle.replace(/(€|eur)/i, "").replace(/[\s\u00a0]/g, "");
const istZahl = (zelle: string) => parseUnitPrice(zahl(zelle)) !== null;
const SATZ = /^(19|7|0)(?:[.,]0+)?\s*%$/;
const einheitAus = (zelle: string, einheiten: readonly string[]) => einheiten.find((e) => sameEntry(e.replace(/\.$/, ""), zelle.replace(/\.$/, "")));

/** Ohne Kopfzeile verrät der Inhalt die Spalte; Zahlen gelten von links als Menge und Einzelpreis, eine laufende Nummer davor nicht */
function ausInhalt(zeilen: readonly string[][], einheiten: readonly string[], articles: readonly ArticleOption[]): Spalte[] {
  const breite = Math.max(...zeilen.map((zeile) => zeile.length));
  const spalten = Array.from({ length: breite }, (_, i) => zeilen.map((zeile) => zeile[i] ?? "").filter((zelle) => zelle !== ""));
  const alle = (i: number, passt: (zelle: string) => boolean) => spalten[i]!.length > 0 && spalten[i]!.every(passt);
  const nummern = new Set(articles.map((article) => article.number).filter(Boolean));
  const ergebnis: Spalte[] = spalten.map((_, i) => {
    if (alle(i, (z) => SATZ.test(z))) return "steuer";
    if (alle(i, (z) => einheitAus(z, einheiten) !== undefined)) return "einheit";
    if (spalten[i]!.length > 0 && spalten[i]!.filter((z) => nummern.has(z)).length * 2 > spalten[i]!.length) return "nummer";
    return "ohne";
  });
  const frei = (test: (i: number) => boolean) => ergebnis.flatMap((spalte, i) => (spalte === "ohne" && spalten[i]!.length > 0 && test(i) ? [i] : []));
  const zahlen = frei((i) => alle(i, istZahl));
  const laufend = zahlen.length > 1 && zahlen[0] === 0 && zeilen.length > 1 && spalten[0]!.every((z, i) => z.replace(/\.$/, "") === String(i + 1));
  const [erste, zweite] = laufend ? zahlen.slice(1) : zahlen;
  const texte = frei((i) => !zahlen.includes(i));
  if (texte[0] !== undefined) ergebnis[texte[0]] = "bezeichnung";
  if (texte[1] !== undefined) ergebnis[texte[1]] = "text";
  if (erste !== undefined && zweite !== undefined) {
    ergebnis[erste] = "menge";
    ergebnis[zweite] = "preis";
  } else if (erste !== undefined) {
    ergebnis[erste] = alle(erste, (z) => /€|eur|[.,]\d{2}\d*$/i.test(z)) ? "preis" : "menge";
  }
  return ergebnis;
}

/** Die Zeilen als Positionen; `einheiten` sind die festen und eigenen, unbekannte bleiben leer und bekommen beim Einfügen die übliche */
export function positionenAusTabelle(text: string, einheiten: readonly string[], articles: readonly ArticleOption[], beleg: Belegpreise): GeleseneZeile[] {
  const zellen = tabellenzellen(text);
  if (zellen.length === 0) return [];
  const kopf = ausKopf(zellen[0]!);
  const zeilen = kopf ? zellen.slice(1) : zellen;
  if (zeilen.length === 0) return [];
  const spalten = kopf ?? ausInhalt(zeilen, einheiten, articles);
  const preisart = kopf && preisartAus(zellen[0]![kopf.indexOf("preis")] ?? "");
  return zeilen.flatMap((zeile) => {
    const wert = (spalte: Spalte) => zeile[spalten.indexOf(spalte)] ?? "";
    const name = wert("bezeichnung").replace(/\s*\n\s*/g, " ");
    // Eine einzelne Textspalte kann auch die Artikelnummern enthalten
    const alsNummer = wert("nummer") === "" && articles.some((a) => a.number !== "" && a.number === name);
    const [nummer, bezeichnung] = alsNummer ? [name, ""] : [wert("nummer"), name];
    if (bezeichnung === "" && nummer === "") return [];
    const article = articles.find((a) => (nummer === "" ? sameEntry(a.description, bezeichnung) : a.number === nummer));
    const satz = SATZ.exec(wert("steuer").replace(/^(\d+(?:[.,]\d+)?)$/, "$1 %"));
    const menge = zahl(wert("menge"));
    const taxRate = satz ? ((Number(satz[1]) * 100) as 1900 | 700 | 0) : null;
    return [
      {
        itemNumber: nummer,
        description: bezeichnung,
        detail: wert("text"),
        // Unlesbares bleibt stehen, damit der Editor es am Feld meldet
        quantity: menge === "" ? "" : parseQuantity(menge) === null ? wert("menge") : menge,
        unit: einheitAus(wert("einheit"), einheiten) ?? "",
        ...preisImBeleg(zahl(wert("preis")), preisart, beleg.mode, taxRate ?? article?.taxRate ?? beleg.taxRate),
        taxRate,
        article: article ?? null,
      },
    ];
  });
}
