import { describe, expect, it } from "vitest";
import { arbeitsanteilProblem, arbeitskostenAnteil } from "./arbeitskosten.ts";
import {
  convertUnitPrice,
  exactOf,
  formatUnitPrice,
  negateUnitPrice,
  parseUnitPrice,
  pricedAmount,
  unitPriceAmount,
  unitPriceFields,
  unitPriceProblem,
  unitPriceText,
} from "./exact-price.ts";
import { computeInvoice, invoiceLineInputSchema } from "./invoice.ts";

const cents = (unitPrice: number) => ({ unitPrice, unitPriceExact: null });
const exact = (unitPriceExact: number) => unitPriceFields(unitPriceExact);

describe("Einzelpreis lesen", () => {
  it.each([
    ["0,0185", exact(185)],
    ["0.0185", exact(185)],
    ["0,3214 €", exact(3214)],
    ["1.234,5678", exact(12_345_678)],
    ["1.2345", exact(12_345)],
    ["0.018", exact(180)],
    ["0,125", exact(1250)],
    ["-0,0085", exact(-85)],
    ["− 0,0185", exact(-185)],
    ["€ 0,0185", exact(185)],
    ["80", cents(8000)],
    ["80,5", cents(8050)],
    ["80,5000", cents(8050)],
    ["12.50", cents(1250)],
    // Drei Ziffern nach dem Punkt sind Tausender wie bei jedem Betrag, außer nach einer führenden Null
    ["1.234", cents(123_400)],
  ])("%s", (input, price) => expect(parseUnitPrice(input)).toEqual(price));

  it.each(["", "0,01855", "abc", "0,0185 x", "1,2,34", "0,01 85"])("%s ist kein Preis", (input) => expect(parseUnitPrice(input)).toBeNull());
});

describe("Einzelpreis zeigen", () => {
  it("nennt nur so viele Stellen wie nötig, mindestens zwei", () => {
    expect(unitPriceText(exact(185))).toBe("0,0185");
    expect(unitPriceText(exact(1250))).toBe("0,125");
    expect(unitPriceText(cents(8000))).toBe("80,00");
    expect(formatUnitPrice(exact(12_345_678))).toBe("1.234,5678\u00a0€");
    expect(formatUnitPrice(exact(185), "USD")).toBe("0,0185\u00a0USD");
    expect(unitPriceAmount(exact(-185))).toBe("0.0185");
    expect(unitPriceAmount(exact(1250))).toBe("0.125");
    expect(unitPriceAmount(cents(123_456))).toBe("1234.56");
    expect(unitPriceAmount(cents(0))).toBe("0.00");
  });

  it("gibt gelesene Preise unverändert zurück", () => {
    for (const text of ["0,0185", "0,125", "80,00", "1.234,5678", "-0,0085"]) expect(unitPriceText(parseUnitPrice(text)!)).toBe(text);
  });
});

describe("Rechnen", () => {
  it("rundet einmal, am Zeilenbetrag", () => {
    // 12.500 Klicks zu 0,0185 € sind 231,25 €; mit gerundetem Preis wären es 250,00 €
    expect(pricedAmount(12_500_000, exact(185))).toBe(23_125);
    expect(pricedAmount(12_500_000, { unitPrice: 2 })).toBe(25_000);
    // 0,5 Cent: vom Nullpunkt weg, wie roundHalfAwayFromZero
    expect(pricedAmount(1000, exact(50))).toBe(1);
    expect(pricedAmount(1000, exact(-50))).toBe(-1);
  });

  it("geht in Summen, Rabatt und Bruttopreise ein und hebt sich im Storno auf", () => {
    const line = { quantity: 3_412_000, ...exact(3214), taxRate: 1900 };
    expect(computeInvoice([line]).totals).toEqual({ net: 109_662, tax: 20_836, gross: 130_498, taxes: [{ rate: 1900, base: 109_662, tax: 20_836 }] });
    const discounted = { ...line, discount: { kind: "prozent" as const, value: 1000 } };
    expect(computeInvoice([discounted], "brutto").lineAmounts).toEqual([98_696]);
    const reversed = computeInvoice([{ ...discounted, ...negateUnitPrice(line) }], "brutto").totals;
    const original = computeInvoice([discounted], "brutto").totals;
    expect([reversed.net, reversed.tax, reversed.gross]).toEqual([-original.net, -original.tax, -original.gross]);
  });

  it("rechnet zwischen netto und brutto mit vier Nachkommastellen um", () => {
    expect(convertUnitPrice(exact(185), 1900, "netto", "brutto")).toEqual(exact(220));
    expect(convertUnitPrice(exact(3214), 1900, "brutto", "netto")).toEqual(exact(2701));
    expect(convertUnitPrice(cents(8000), 1900, "netto", "brutto")).toEqual(cents(9520));
  });

  it("vergleicht den Arbeitsanteil mit dem genauen Preis", () => {
    const line = { quantity: 1_000_000, ...exact(12_550), taxRate: 1900, arbeitskosten: true, arbeitsanteil: { kind: "betrag" as const, value: 100 } };
    expect(arbeitskostenAnteil([line], "netto")).toBe(119_000);
    expect(arbeitsanteilProblem({ ...line, arbeitsanteil: { kind: "betrag", value: 126 } })).not.toBeNull();
  });
});

it("nimmt nur zusammengehörige Preise an", () => {
  expect(unitPriceProblem(exact(185))).toBeNull();
  expect(unitPriceProblem({ unitPrice: 1, unitPriceExact: 185 })).not.toBeNull();
  expect(exactOf(cents(80))).toBe(8000);
  const line = { description: "Klicks", quantity: 1000, unit: "Stk.", taxRate: 1900 };
  expect(invoiceLineInputSchema.parse({ ...line, unitPrice: 2, unitPriceExact: 185 })).toMatchObject(exact(185));
  // Alte Entwürfe und Aufrufer ohne das Feld bleiben, wie sie sind
  expect(invoiceLineInputSchema.parse({ ...line, unitPrice: 2 })).not.toHaveProperty("unitPriceExact");
});
