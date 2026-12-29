import type { Einheit } from "./einheit.ts";
import type { Millis, PriceMode } from "./invoice.ts";
import { formatCurrency, formatDecimal, parseEuro, roundHalfAwayFromZero, taxIncluded, taxOf, type BasisPoints, type Cents } from "./money.ts";

/*
 * Einzelpreise mit bis zu vier Nachkommastellen, etwa 0,0185 € je Klick oder 0,3214 € je kWh. `unitPrice` bleibt überall der
 * Preis in ganzen Cent, `unitPriceExact` steht daneben und nur, wenn Cent nicht reichen: So behalten alte Positionen samt
 * ihren Siegeln ihren Inhalt. Gerundet wird einmal, am Zeilenbetrag; der Einzelpreis der E-Rechnung (BT-146) hat nach
 * EN 16931 keine Grenze bei den Nachkommastellen, der Zeilenbetrag (BT-131) zwei (BR-DEC-23).
 */

/** Einzelpreis in Zehntausendsteln der Währung: 0,0185 € = 185 */
export type ExactPrice = Einheit<"ExactPrice">;

/** Einzelpreis einer Position oder eines Artikels: in Cent und, wenn er feiner ist, genau */
export interface UnitPrice {
  unitPrice: Cents;
  unitPriceExact?: ExactPrice | null | undefined;
}

/** Der Preis in Zehntausendsteln, auch wenn er auf Cent steht */
export const exactOf = ({ unitPrice, unitPriceExact }: UnitPrice): ExactPrice => unitPriceExact ?? unitPrice * 100;

/** Beide Felder zu einem Preis in Zehntausendsteln; glatte Cent brauchen das genaue Feld nicht */
export const unitPriceFields = (exact: ExactPrice): { unitPrice: Cents; unitPriceExact: ExactPrice | null } => ({
  unitPrice: roundHalfAwayFromZero(exact / 100),
  unitPriceExact: exact % 100 === 0 ? null : exact,
});

/** Die Felder eines Preises, wie sie gespeichert werden: ohne genaues Feld null statt undefined */
export const storedUnitPrice = (price: UnitPrice) => ({ unitPrice: price.unitPrice, unitPriceExact: price.unitPriceExact ?? null });

/** Nur das genaue Feld, wo es gebraucht wird; so bleiben Daten ohne feinen Preis, wie sie waren */
export const exactField = ({ unitPriceExact }: Pick<UnitPrice, "unitPriceExact">): { unitPriceExact?: ExactPrice } =>
  unitPriceExact === null || unitPriceExact === undefined ? {} : { unitPriceExact };

/** Umgekehrtes Vorzeichen für Storno und Korrektur */
export const negateUnitPrice = ({ unitPrice, unitPriceExact }: UnitPrice) => ({
  unitPrice: 0 - unitPrice,
  ...exactField({ unitPriceExact: unitPriceExact ? -unitPriceExact : null }),
});

/** Beide Felder müssen denselben Preis nennen, der genaue auf Cent gerundet; null = in Ordnung */
export function unitPriceProblem({ unitPrice, unitPriceExact }: UnitPrice): string | null {
  if (unitPriceExact === null || unitPriceExact === undefined) return null;
  return roundHalfAwayFromZero(unitPriceExact / 100) === roundHalfAwayFromZero(unitPrice) ? null : "Der genaue Einzelpreis passt nicht zum Einzelpreis in Cent";
}

/** Menge × Einzelpreis, einmal kaufmännisch auf Cent gerundet */
export function pricedAmount(quantity: Millis, price: UnitPrice): Cents {
  const { unitPrice, unitPriceExact } = price;
  if (unitPriceExact === null || unitPriceExact === undefined) return roundHalfAwayFromZero((quantity * unitPrice) / 1000);
  return roundHalfAwayFromZero((quantity * unitPriceExact) / 100_000);
}

/** Wie convertPrice (invoice.ts); ein feiner Preis behält auch umgerechnet vier Nachkommastellen. Wer ihn nicht mitliest, fällt hier auf. */
export function convertUnitPrice(
  price: { unitPrice: Cents; unitPriceExact: ExactPrice | null | undefined },
  taxRate: BasisPoints,
  from: PriceMode,
  to: PriceMode,
): { unitPrice: Cents; unitPriceExact: ExactPrice | null } {
  if (from === to) return storedUnitPrice(price);
  const convert = (value: number) => (to === "brutto" ? value + taxOf(value, taxRate) : value - taxIncluded(value, taxRate));
  const { unitPrice, unitPriceExact } = price;
  if (unitPriceExact === null || unitPriceExact === undefined) return { unitPrice: convert(unitPrice), unitPriceExact: null };
  return unitPriceFields(convert(unitPriceExact));
}

const exactFormat = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Fürs Eingabefeld und ohne Währung: „80,00“, „0,0185“ */
export const unitPriceText = (price: UnitPrice): string =>
  price.unitPriceExact === null || price.unitPriceExact === undefined ? formatDecimal(price.unitPrice) : exactFormat.format(price.unitPriceExact / 10_000);

/** Mit Währung: „80,00 €“, „0,0185 €“ */
export const formatUnitPrice = (price: UnitPrice, currency = "EUR"): string =>
  price.unitPriceExact === null || price.unitPriceExact === undefined
    ? formatCurrency(price.unitPrice, currency)
    : `${unitPriceText(price)}\u00a0${currency === "EUR" ? "€" : currency}`;

/** Für XML und CSV mit Punkt als Dezimaltrenner und ohne Vorzeichen: 185 → "0.0185", 8000 Cent → "80.00" */
export function unitPriceAmount(price: UnitPrice): string {
  const digits = String(Math.abs(exactOf(price))).padStart(5, "0");
  return `${digits.slice(0, -4)}.${digits.slice(-4).replace(/0{1,2}$/, "")}`;
}

// Mehr als zwei Nachkommastellen. Mit Punkt nur, wo er kein Tausendertrenner sein kann: „0.018“ und „1.2345“, nicht „1.234“
const FINE_COMMA = /^([^,]*,\d{2})(\d{1,2})(\D*)$/;
const FINE_DOT = /^([-+−–]?\s*)(0\.\d{3}|\d+\.\d{4})(?!\d)/;

/** Liest einen Einzelpreis wie parseEuro, dazu bis zu vier Nachkommastellen: „0,0185“, „1.234,5678 €“, „0.0185“ */
export function parseUnitPrice(input: string): { unitPrice: Cents; unitPriceExact: ExactPrice | null } | null {
  const text = input.trim().replace(FINE_DOT, (_, sign: string, number: string) => `${sign}${number.replace(".", ",")}`);
  const fine = FINE_COMMA.exec(text);
  if (!fine) {
    const cents = parseEuro(text);
    return cents === null ? null : { unitPrice: cents, unitPriceExact: null };
  }
  const [, front = "", rest = "", unit = ""] = fine;
  const cents = parseEuro(front + unit);
  if (cents === null) return null;
  const exact = Math.abs(cents) * 100 + Number(rest.padEnd(2, "0"));
  if (!Number.isSafeInteger(exact)) return null;
  return unitPriceFields(/[-−–]/.test(front) && exact !== 0 ? -exact : exact);
}
