import { describe, expect, it } from "vitest";
import { allocateSplitTax, documentSplitPosting, splitIssues, type DocumentSplitLine } from "./document-split.ts";
import { documentEuer } from "./euer-beleg.ts";
import { totalsFromTaxes } from "./invoice.ts";
import { documentPosting, EXPENSE_CATEGORIES, ACCOUNTS, type Kontenrahmen } from "./posting.ts";
import { steuerSatzHinweise } from "./steuer-satz.ts";
import { verprobeBuchung } from "./ust-verprobung.ts";
import { verteileVorsteuer } from "./vorsteuerabzug.ts";

/* Abzug auf einer anderen Kategorie im selben Steuersatz und nachberechnete Umsatzsteuer ohne Netto */

const beleg: DocumentSplitLine[] = [
  { category: "software", taxRate: 1900, net: 120_00 },
  { category: "buero", taxRate: 1900, net: -20_00 },
];
const betraege = [{ taxRate: 1900, net: 100_00, tax: 19_00 }];
const summen = totalsFromTaxes([{ rate: 1900, base: 100_00, tax: 19_00 }]);
const saldo = (zeilen: { account: string; debit: number; credit: number }[], konto: string) =>
  zeilen.filter((z) => z.account === konto).reduce((s, z) => s + z.debit - z.credit, 0);

describe.each(["SKR03", "SKR04"] as const)("Plus und Minus im selben Satz, %s", (kr: Kontenrahmen) => {
  const konto = (kategorie: "software" | "buero") => EXPENSE_CATEGORIES[kategorie][kr];
  const buchen = (abzug: boolean | number) => documentSplitPosting(summen, allocateSplitTax(beleg, betraege), kr, "einzelunternehmen", "bank", abzug);

  it("bucht jede Kategorie mit ihrem Betrag, die Vorsteuer und die Verbindlichkeit wie auf dem Beleg", () => {
    expect(splitIssues(allocateSplitTax(beleg, betraege), betraege)).toEqual([]);
    const zeilen = buchen(true);
    expect(saldo(zeilen, konto("software"))).toBe(120_00);
    expect(saldo(zeilen, konto("buero"))).toBe(-20_00);
    expect(saldo(zeilen, ACCOUNTS[kr].vorsteuer[1900])).toBe(19_00);
    expect(saldo(zeilen, ACCOUNTS[kr].verbindlichkeiten)).toBe(-119_00);
    expect(zeilen).toHaveLength(4);
    expect(verprobeBuchung(kr, "ist", zeilen)).toEqual([]);
  });

  it.each([
    [5000, 131_40, -21_90, 9_50],
    [false, 142_80, -23_80, 0],
  ] as const)("mit Vorsteuerabzug %s trägt jede Kategorie ihre nicht abziehbare Steuer", (abzug, software, buero, vorsteuer) => {
    const zeilen = buchen(abzug);
    expect(saldo(zeilen, konto("software"))).toBe(software);
    expect(saldo(zeilen, konto("buero"))).toBe(buero);
    expect(saldo(zeilen, ACCOUNTS[kr].vorsteuer[1900])).toBe(vorsteuer);
    expect(verprobeBuchung(kr, "ist", zeilen)).toEqual([]);
  });

  it("nachberechnete Umsatzsteuer ohne Netto: allein die Vorsteuer, ohne Abzug Aufwand der Kategorie", () => {
    const nur = totalsFromTaxes([{ rate: 1900, base: 0, tax: 190_00 }]);
    const zeilen = documentPosting(nur, "software", kr, "einzelunternehmen", "bank");
    expect(zeilen.map((z) => [z.account, z.debit, z.credit])).toEqual([
      [ACCOUNTS[kr].vorsteuer[1900], 190_00, 0],
      [ACCOUNTS[kr].verbindlichkeiten, 0, 190_00],
    ]);
    expect(verprobeBuchung(kr, "ist", zeilen)).toEqual([]);
    expect(saldo(documentPosting(nur, "software", kr, "einzelunternehmen", "bank", false), konto("software"))).toBe(190_00);
    // Fehlt dem Aufwand daneben der Steuerschlüssel, fällt es weiter auf
    expect(verprobeBuchung(kr, "ist", [...zeilen, { account: konto("software"), debit: 100_00, credit: 0, taxCode: null }])).toHaveLength(1);
  });
});

describe("Vorsteuer und EÜR", () => {
  it("ganz abziehbar behält jede Zeile ihre Steuer, auch wenn sich Plus und Minus fast aufheben", () => {
    const zeilen = allocateSplitTax(
      [
        { category: "software", taxRate: 1900, net: 333_33 },
        { category: "buero", taxRate: 1900, net: -333_31 },
      ],
      [{ taxRate: 1900, net: 2, tax: 0 }],
    );
    expect(verteileVorsteuer(zeilen, [{ taxRate: 1900, tax: 0 }])).toEqual(zeilen.map((z) => z.tax));
  });

  it("zwei Teilzahlungen ergeben je Kategorie den Betrag des Belegs", () => {
    const splits = allocateSplitTax(beleg, betraege);
    const zahlung = { kind: "document" as const, totals: summen, splits, category: "software" as const, vorsteuerAbzug: true };
    const wirkung = [50_01, 68_99].map((paid) => documentEuer({ ...zahlung, paid } as never, paid));
    const summe = (kategorie: string) => wirkung.flatMap((w) => w.expenses.filter((e) => e.category === kategorie)).reduce((s, e) => s + e.amount, 0);
    expect(Math.abs(summe("software") - 120_00)).toBeLessThanOrEqual(1);
    expect(Math.abs(summe("buero") + 20_00)).toBeLessThanOrEqual(1);
  });

  it("nur Umsatzsteuer nennt der Hinweis beim Namen", () => {
    expect(steuerSatzHinweise([{ taxRate: 1900, net: 0, tax: 190_00 }])).toEqual([
      "Steuersatz 19\u00a0%: Hier stehen 190,00\u00a0€ Umsatzsteuer ohne Netto. Richtig ist das, wenn der Lieferant nur die Umsatzsteuer zu einer früheren Rechnung nachberechnet.",
    ]);
    const allein = allocateSplitTax([{ category: "software", taxRate: 1900, net: 0 }], [{ taxRate: 1900, net: 0, tax: 190_00 }]);
    expect(allein[0]!.tax).toBe(190_00);
  });
});
