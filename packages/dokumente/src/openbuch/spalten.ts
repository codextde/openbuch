import { type Blatt, DEFAULT_BLATT, FESTE_SPALTEN, type TabellenSpalte } from "@haben/core";
import type { Texts } from "../i18n.ts";
import { columnAmount, discountText } from "../positionen.ts";
import type { InvoiceDocumentLine, Letterhead } from "../types.ts";

/*
 * Spalten der Positionstabelle in der Reihenfolge und mit den Namen der Gestaltung und der Übertrag je Position (Vorgaben in
 * packages/core/src/openbuch/blatt.ts). Die Vorlage setzt nur, was hier steht.
 */

type Zeile = Pick<InvoiceDocumentLine, "position"> & Partial<Pick<InvoiceDocumentLine, "gtin" | "discount" | "hidePrice">>;

interface Blattdaten {
  labels: { columns: Record<string, string>; page: string[] };
  itemNumbers: boolean;
  hideVatColumn?: boolean;
  noPrices?: boolean;
  lines: { unitPrice: string }[];
}

const einstellungen = (options: Letterhead["options"]): Blatt => options?.blatt ?? DEFAULT_BLATT;

/** Eigene Namen nur auf deutschen Belegen; bei Bruttopreisen heißt der Betrag weiter „Brutto“ */
function eigeneNamen(blatt: Blatt, deutsch: boolean, gross: boolean): Record<string, string> {
  if (!deutsch) return {};
  return Object.fromEntries(Object.entries(blatt.spaltenNamen).filter(([key, name]) => name && !(gross && key === "net")));
}

/** Ergänzt Belegdaten um tableColumns, die Felder der zusätzlichen Spalten und den Übertrag */
export function mitSpalten<B extends Blattdaten>(
  body: B,
  doc: { lines: readonly Zeile[]; options?: Letterhead["options"]; language?: string | undefined },
  t: Texts,
  { gross = false, uebertrag }: { gross?: boolean; uebertrag?: readonly string[] | undefined } = {},
) {
  const blatt = einstellungen(doc.options);
  const rabatt = !body.noPrices && blatt.rabattSpalte && doc.lines.some((line) => line.discount && !line.hidePrice);
  const da: Record<TabellenSpalte, boolean> = {
    pos: true,
    itemNumber: body.itemNumbers,
    gtin: blatt.gtin && doc.lines.some((line) => line.gtin),
    description: true,
    quantity: true,
    unitPrice: !body.noPrices && blatt.einzelpreis,
    discount: rabatt,
    vat: !body.noPrices && !body.hideVatColumn,
    net: !body.noPrices,
  };
  const zusatz = { ...(da.gtin && { gtin: t.extraColumns.gtin }), ...(rabatt && { discount: t.extraColumns.discount }) };
  const columns: Record<string, string> = { ...body.labels.columns, ...zusatz, ...eigeneNamen(blatt, doc.language !== "en", gross) };
  const folge = (["pos", ...blatt.spaltenFolge.filter((key) => !FESTE_SPALTEN.has(key)), "net"] as const).filter((key) => da[key]);
  const { labels: _labels, lines: _lines, ...rest } = body;
  return {
    ...rest,
    labels: { ...body.labels, columns, ...(uebertrag ? { carry: t.carry } : {}) },
    tableColumns: folge.map((key) => ({ key, label: columns[key] ?? "" })),
    lines: body.lines.map((line: B["lines"][number], i) => ({
      ...line,
      ...(blatt.einzelpreis ? {} : { unitPrice: "" }),
      ...(da.gtin ? { gtin: doc.lines[i]!.gtin ?? "" } : {}),
      ...(rabatt ? { discountShort: doc.lines[i]!.discount && !doc.lines[i]!.hidePrice ? discountText(doc.lines[i]!.discount!, t) : "" } : {}),
      ...(uebertrag ? { carry: uebertrag[i]! } : {}),
    })),
  };
}

/**
 * Summe der Beträge bis zu jeder Position, wie die Zwischensumme auch über ausgeblendete Preise und ohne optionale Positionen.
 * Gerechnet wird mit dem Betrag, nicht mit der Spalte: Ausgeblendete Spalten ändern ihn nicht. Undefined ohne Übertrag
 */
export function uebertraege<L extends InvoiceDocumentLine>(
  lines: readonly L[],
  t: Texts,
  { gross, counts, options }: { gross: boolean; counts?: ((line: L) => boolean) | undefined; options?: Letterhead["options"] },
): string[] | undefined {
  if (!einstellungen(options).uebertrag || lines.length < 2) return undefined;
  const betraege = lines.map((line) => (counts && !counts(line) ? 0 : columnAmount(line, gross)));
  return betraege.map((_, i) => t.money(betraege.slice(0, i + 1).reduce((summe, betrag) => summe + betrag, 0)));
}
