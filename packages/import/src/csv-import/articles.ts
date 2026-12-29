import {
  type ArticleKind,
  type BasisPoints,
  type Cents,
  convertUnitPrice,
  exactOf,
  type ExactPrice,
  gtinProblem,
  kompakteGtin,
  type UnitPrice,
} from "@haben/core";
import { type ColumnMapping, type ImportField, rowReader } from "./mapping.ts";
import { duplicateKey, type RowCandidate } from "./plan.ts";
import type { CsvTable } from "./read.ts";
import { parseImportPrice, parseImportTaxRate, parseImportUnit } from "./values.ts";

/**
 * Artikel aus CSV, Spaltennamen wie in der Mustervorlage von Lexware Office für Produkte und Services (Artikelnummer,
 * Bezeichnung, Beschreibung, Einheit, Steuerart, Verkaufspreis, Notiz; Lexware-Hilfe „Produkte und Services per
 * CSV-Datei importieren“: https://help.lexware.de/de-form/articles/548269-produkte-und-services-per-csv-datei-importieren)
 * und den Feldern der Lexware-API (articleNumber, title …). Ein bloßes „Verkaufspreis“ ordnet Haben nicht selbst zu:
 * Ob er netto oder brutto ist, hängt in Lexware Office von den Allgemeinen Einstellungen ab.
 */
export const ARTICLE_FIELDS = [
  { key: "number", label: "Artikelnummer", aliases: ["Artikelnummer", "Artikelnr", "Art.-Nr.", "Produktnummer", "Nummer", "articleNumber", "SKU"] },
  { key: "gtin", label: "GTIN", hint: "EAN mit 8, 12, 13 oder 14 Ziffern", aliases: ["GTIN", "EAN", "GTIN/EAN", "EAN/GTIN", "EAN-Code", "Barcode"] },
  { key: "kind", label: "Art", hint: "Produkt oder Dienstleistung; leer = nach der Einheit", aliases: ["Art", "Artikelart", "Artikeltyp", "Typ", "type"] },
  {
    key: "description",
    label: "Bezeichnung",
    aliases: ["Bezeichnung", "Titel", "Artikelbezeichnung", "Artikelname", "Produktname", "Leistung", "Name", "title"],
  },
  { key: "detail", label: "Beschreibung", hint: "Text unter der Bezeichnung", aliases: ["Beschreibung", "Langtext", "Positionstext", "description"] },
  // Texte für Belege auf Englisch (#2150); eine Datei ohne diese Spalten lässt sie leer
  {
    key: "descriptionEn",
    label: "Bezeichnung englisch",
    hint: "Für Belege auf Englisch",
    aliases: ["Bezeichnung englisch", "Bezeichnung (englisch)", "Bezeichnung EN", "Englische Bezeichnung", "title_en", "titleEn"],
  },
  {
    key: "detailEn",
    label: "Beschreibung englisch",
    hint: "Für Belege auf Englisch",
    aliases: ["Beschreibung englisch", "Beschreibung (englisch)", "Beschreibung EN", "Englische Beschreibung", "description_en", "descriptionEn"],
  },
  { key: "unit", label: "Einheit", hint: "Std., Tag, Monat, Stk., Psch. oder km; leer = Stk.", aliases: ["Einheit", "Mengeneinheit", "unitName"] },
  {
    key: "netPrice",
    label: "Nettopreis",
    hint: "Betrag wie 1.234,56",
    aliases: ["Nettopreis", "Preis netto", "Netto", "Verkaufspreis netto", "Einzelpreis netto", "Einzelpreis", "Preis", "netPrice"],
  },
  {
    key: "grossPrice",
    label: "Bruttopreis",
    hint: "Nur ohne Nettopreis: Artikel mit Endpreis",
    aliases: ["Bruttopreis", "Preis brutto", "Brutto", "Verkaufspreis brutto", "grossPrice"],
  },
  {
    key: "taxRate",
    label: "Steuersatz",
    hint: "19, 7 oder 0",
    aliases: [
      "Steuersatz",
      "Umsatzsteuer",
      "Umsatzsteuersatz",
      "USt",
      "USt-Satz",
      "MwSt",
      "MwSt-Satz",
      "Mehrwertsteuer",
      "Steuerart",
      "taxRate",
      "taxRatePercentage",
    ],
  },
  {
    key: "purchasePrice",
    label: "Einkaufspreis",
    hint: "Netto je Einheit, nur für dich",
    aliases: ["Einkaufspreis", "Einkaufspreis netto", "EK", "EK netto", "EK-Preis", "purchasePrice"],
  },
  { key: "note", label: "Notiz", aliases: ["Notiz", "Bemerkung", "Interne Notiz", "note"] },
] as const satisfies readonly ImportField[];

export interface ArticleRow {
  number: string;
  gtin: string;
  /** Fehlt sie, gilt die Einheit */
  kind?: ArticleKind | undefined;
  description: string;
  detail: string;
  descriptionEn: string;
  detailEn: string;
  unit: string;
  unitPrice: Cents;
  /** Nur bei mehr als zwei Nachkommastellen */
  unitPriceExact?: ExactPrice | null | undefined;
  taxRate: 0 | 700 | 1900;
  priceIncludesTax: boolean;
  /** Netto in Zehntausendsteln */
  purchasePriceExact: ExactPrice | null;
  note: string;
}

/** toCsv stellt Texten mit = + - @ ein Hochkomma voran, damit Excel sie nicht rechnet. Beim Einlesen des eigenen Exports fällt es weg. */
const ohneHochkomma = (text: string): string => text.replace(/^'(?=[=+\-@])/, "");

/** „Produkt“ oder „Dienstleistung“, auch wie andere Programme es nennen; null = unbekannt */
function parseKind(raw: string): ArticleKind | null {
  if (/^(?:produkte?|ware|artikel|product|p)$/i.test(raw)) return "produkt";
  return /^(?:dienstleistung(?:en)?|leistung|services?|d|s)$/i.test(raw) ? "dienstleistung" : null;
}

/** Tabellenprogramme kürzen lange Zahlen auf „4,00638E+12“; daraus wird die Nummer nicht wieder */
const gtinFehler = (gtin: string): string | null =>
  /E\+?\d+$/i.test(gtin) ? `GTIN „${gtin}“ ist gekürzt; formatiere die Spalte in der Tabelle als Text` : gtinProblem(gtin);

/** Abstand zwischen Bruttopreis und Netto samt Steuer in Cent */
const grossGap = (net: UnitPrice, gross: UnitPrice, rate: BasisPoints) =>
  Math.abs(exactOf(convertUnitPrice({ ...net, unitPriceExact: exactOf(net) }, rate, "netto", "brutto")) - exactOf(gross)) / 100;

/**
 * Preis: Nettopreis, sonst Bruttopreis (Artikel mit Endpreis). Stehen beide da wie im Export von Lexware Office, gilt
 * der Nettopreis, und der Bruttopreis muss auf den Cent dazu passen; sonst wäre unklar, welcher stimmt.
 */
function price(net: string, gross: string, rate: BasisPoints | null): (UnitPrice & { priceIncludesTax: boolean }) | string {
  const parsedNet = net ? parseImportPrice(net, "Nettopreis") : null;
  const parsedGross = gross ? parseImportPrice(gross, "Bruttopreis") : null;
  if (parsedNet && !parsedNet.ok) return parsedNet.error;
  if (parsedGross && !parsedGross.ok) return parsedGross.error;
  if (parsedNet?.ok) {
    if (parsedGross?.ok && rate !== null && grossGap(parsedNet.value, parsedGross.value, rate) >= 1.5) {
      return `Nettopreis ${net} und Bruttopreis ${gross} passen nicht zum Steuersatz`;
    }
    return { ...parsedNet.value, priceIncludesTax: false };
  }
  if (parsedGross?.ok) return { ...parsedGross.value, priceIncludesTax: true };
  return "Preis fehlt (Netto- oder Bruttopreis)";
}

/** units: Bezeichnungen der eigenen Einheiten (#748), damit auch „UE“ oder „m²“ erkannt werden */
export function articleCandidates(table: CsvTable, mapping: ColumnMapping, units: readonly string[] = []): RowCandidate<ArticleRow>[] {
  return table.rows.map((row) => {
    const read = rowReader(row, mapping, ARTICLE_FIELDS, table.header.length);
    const { errors } = read;
    const text = (key: string) => ohneHochkomma(read.text(key));
    const zahl = (key: string) => ohneHochkomma(read.raw(key));
    const number = text("number");
    const description = text("description");
    const detail = text("detail");
    const descriptionEn = text("descriptionEn");
    const detailEn = text("detailEn");
    const note = text("note");
    const gtin = kompakteGtin(zahl("gtin"));
    const gtinError = gtinFehler(gtin);
    if (gtinError) errors.push(gtinError);
    const rawKind = read.raw("kind");
    const kind = rawKind ? parseKind(rawKind) : undefined;
    if (kind === null) errors.push(`Art „${rawKind}“; möglich sind Produkt und Dienstleistung`);
    const rawPurchase = zahl("purchasePrice");
    const purchase = rawPurchase ? parseImportPrice(rawPurchase, "Einkaufspreis") : null;
    if (purchase && !purchase.ok) errors.push(purchase.error);
    else if (purchase && exactOf(purchase.value) < 0) errors.push("Einkaufspreis ist negativ");
    if (!description) errors.push("Bezeichnung fehlt");
    const unit = parseImportUnit(read.raw("unit"), units);
    if (!unit.ok) errors.push(unit.error);
    // Ohne Angabe kein stiller Standard: Kleinunternehmer brauchen 0 %, alle anderen meist 19 %
    const rawRate = read.raw("taxRate");
    const rate = rawRate ? parseImportTaxRate(rawRate) : null;
    if (!rate) errors.push("Steuersatz fehlt");
    else if (!rate.ok) errors.push(rate.error);
    const prices = price(zahl("netPrice"), zahl("grossPrice"), rate?.ok ? rate.value : null);
    if (typeof prices === "string") errors.push(prices);
    const value: ArticleRow | null =
      errors.length > 0 || !unit.ok || !rate?.ok || typeof prices === "string"
        ? null
        : {
            number,
            gtin,
            ...(kind ? { kind } : {}),
            description,
            detail,
            descriptionEn,
            detailEn,
            unit: unit.value,
            taxRate: rate.value,
            ...prices,
            purchasePriceExact: purchase?.ok ? exactOf(purchase.value) : null,
            note,
          };
    return {
      line: row.line,
      title: [number, description].filter(Boolean).join(" · ") || "(ohne Bezeichnung)",
      value,
      errors,
      keys: articleKeys({ number, description }),
    };
  });
}

/** Mit Artikelnummer ist sie das Merkmal; ohne Nummer die Bezeichnung (Groß- und Kleinschreibung egal) */
export function articleKeys(a: { number: string; description: string }) {
  return a.number.trim() ? duplicateKey("Artikelnummer", a.number) : duplicateKey("Bezeichnung", a.description);
}

/**
 * Merkmale eines Artikels im Bestand: Nummer und Bezeichnung. Eine Zeile ohne Nummer erkennt der Import so auch an
 * einem gleichnamigen Artikel mit Nummer; eine Zeile mit anderer Nummer bleibt ein eigener Artikel.
 */
export function articleStockKeys(a: { number: string; description: string }) {
  return [...duplicateKey("Artikelnummer", a.number), ...duplicateKey("Bezeichnung", a.description)];
}
