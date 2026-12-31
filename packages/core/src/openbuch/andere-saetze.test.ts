import { describe, expect, it } from "vitest";
import { euerAusZeilen } from "../journal-euer.ts";
import { computeInvoiceTotals } from "../invoice.ts";
import { invoicePaymentPosting } from "../ist-zahlung.ts";
import { kennzahlenAusJournal, type JournalKennzahlen } from "../journal-kennzahlen.ts";
import type { Kontenrahmen, Versteuerung } from "../kontenplan.ts";
import { ossProbleme } from "../oss.ts";
import { documentPosting, invoicePosting, invoiceWriteOffPosting } from "../posting.ts";
import { customRateProblem, umsatzSaetzeAm, umsatzSatzProblem } from "../tax-rate.ts";
import { computeUstva } from "../ustva.ts";

// 1.000 € zu 16 % und 200 € zu 5 %: Steuer 160 € und 10 €, brutto 1.370 €
const beleg = computeInvoiceTotals([
  { quantity: 1000, unitPrice: 100_000, taxRate: 1600 },
  { quantity: 1000, unitPrice: 20_000, taxRate: 500 },
]);

const rahmen: Kontenrahmen[] = ["SKR03", "SKR04"];
const nurWerte = (k: JournalKennzahlen) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== 0));
const ausgeglichen = (zeilen: readonly { debit: number; credit: number }[]) => zeilen.reduce((s, z) => s + z.debit - z.credit, 0);

describe.each(rahmen)("16 % und 5 % aus dem 2. Halbjahr 2020, %s", (kr) => {
  const konten = kr === "SKR03" ? { erloese: "8200", ust: "1770", offen: "1760" } : { erloese: "4200", ust: "3800", offen: "3810" };
  const kennzahlen = (versteuerung: Versteuerung, ...buchungen: Parameters<typeof kennzahlenAusJournal>[2]) =>
    nurWerte(kennzahlenAusJournal(kr, versteuerung, buchungen));

  it("bucht auf Konten ohne Satz mit eigenem Schlüssel", () => {
    const soll = invoicePosting(beleg, kr, "soll");
    expect(ausgeglichen(soll)).toBe(0);
    expect(soll.filter((z) => z.taxCode).map((z) => [z.account, z.taxCode, z.credit])).toEqual([
      [konten.erloese, "USt16", 100_000],
      [konten.ust, "USt16", 16_000],
      [konten.erloese, "USt5", 20_000],
      [konten.ust, "USt5", 1_000],
    ]);
    expect(invoicePosting(beleg, kr, "ist").map((z) => z.account)).toContain(konten.offen);
  });

  it("meldet bei Soll mit der Rechnung, bei Ist erst mit der Zahlung, in Kz 35 und 36", () => {
    const wie = { kz35: 120_000, kz36: 17_000 };
    expect(kennzahlen("soll", invoicePosting(beleg, kr, "soll"))).toEqual(wie);
    const rechnung = invoicePosting(beleg, kr, "ist");
    expect(kennzahlen("ist", rechnung)).toEqual({});
    const zahlung = invoicePaymentPosting(beleg, beleg.gross, kr, "ist");
    expect(ausgeglichen(zahlung)).toBe(0);
    expect(kennzahlen("ist", rechnung, zahlung)).toEqual(wie);
    // „Nicht fällig“ ist nach der Zahlung leer
    expect(ausgeglichen([...rechnung, ...zahlung].filter((z) => z.account === konten.offen))).toBe(0);
  });

  it("nimmt Teilzahlung, Skonto und Korrektur mit demselben Satz zurück", () => {
    const skonto = invoiceWriteOffPosting("skonto", beleg, 13_700, kr, "soll");
    expect(ausgeglichen(skonto)).toBe(0);
    expect(kennzahlen("soll", skonto)).toEqual({ kz35: -12_000, kz36: -1_700 });
    const storno = computeInvoiceTotals([{ quantity: 1000, unitPrice: -50_000, taxRate: 1600 }]);
    expect(kennzahlen("soll", invoicePosting(storno, kr, "soll"))).toEqual({ kz35: -50_000, kz36: -8_000 });
    const halb = invoicePaymentPosting(beleg, 68_500, kr, "ist");
    expect(kennzahlen("ist", halb)).toEqual({ kz35: 60_000, kz36: 8_500 });
    // Ein Forderungsausfall mindert Kz 35 und steht zusätzlich in Kz 50
    expect(kennzahlen("soll", invoiceWriteOffPosting("forderungsausfall", beleg, beleg.gross, kr, "soll"))).toEqual({
      kz35: -120_000,
      kz36: -17_000,
      kz50: 120_000,
    });
  });

  it("bucht den Erwerb aus der EU zu 16 % und 5 % in Kz 95 und 98, die Vorsteuer in Kz 61", () => {
    const erwerb = { ...beleg, gross: beleg.net };
    const buchung = documentPosting(erwerb, "wareneinkauf", kr, "einzelunternehmen", "bank", true, undefined, 0, "ig_erwerb");
    expect(ausgeglichen(buchung)).toBe(0);
    expect(kennzahlen("ist", buchung)).toEqual({ kz95: 120_000, kz98: 17_000, kz61: 17_000 });
  });

  it("zählt die Einnahme in der EÜR zu den umsatzsteuerpflichtigen", () => {
    expect(euerAusZeilen(kr, invoicePosting(beleg, kr, "soll")).zeilen).toEqual({ einnahmenSteuerpflichtig: 120_000, vereinnahmteUst: 17_000 });
  });

  it("lässt ein übernommenes Journal auf dem Konto ohne Satz, wie es ist", () => {
    expect(kennzahlen("soll", [{ account: konten.ust, debit: 0, credit: 16_000, taxCode: null }])).toEqual({});
  });
});

describe("Voranmeldung", () => {
  it("nimmt die Steuer zu anderen Sätzen in Kz 83", () => {
    const f = computeUstva({ kz81: 0, kz86: 0, kz66: 0, kz35: 120_050, kz36: 17_000, kz95: 50_000, kz98: 8_000, kz61: 8_000 });
    expect([f.kz35, f.kz36, f.kz95, f.kz98, f.kz83]).toEqual([120_000, 17_000, 50_000, 8_000, 17_000]);
  });
});

describe("Sätze nach dem Tag der Leistung", () => {
  it("bietet 16 % und 5 % nur für Leistungen vom 1. Juli bis 31. Dezember 2020", () => {
    expect(umsatzSaetzeAm("2020-06-30")).toEqual([1900, 700, 0]);
    expect(umsatzSaetzeAm("2020-07-01")).toEqual([1900, 1600, 700, 500, 0]);
    expect(umsatzSaetzeAm("2020-12-31")).toEqual([1900, 1600, 700, 500, 0]);
    expect(umsatzSaetzeAm("2021-01-01")).toEqual([1900, 700, 0]);
    expect(umsatzSatzProblem([1900, 1600], "2026-03-01")).toBe("16\u00a0% Umsatzsteuer gab es nur für Leistungen vom 1. Juli bis 31. Dezember 2020");
    expect(umsatzSatzProblem([1600], "2020-09-01")).toBeNull();
  });

  it("lässt die Rechnung über eine Leistung von 2020 zu, eine von heute nicht", () => {
    const rechnung = (leistungstag: string) =>
      ossProbleme({
        treatment: "regulaer",
        taxDetails: null,
        rates: [1600],
        leistungstag,
        kunde: { land: "DE" },
        currency: "EUR",
        abschlag: false,
        kleinunternehmer: false,
        zielland: false,
      });
    expect(rechnung("2020-10-01")).toEqual([]);
    expect(rechnung("2026-10-01")).toHaveLength(1);
  });

  it("lässt den Erwerb zu 16 % von 2020 zu, § 13b nicht", () => {
    const pruefe = (reverseCharge: string, date: string) =>
      customRateProblem({ rates: [1600], date, averageTaxRateApplies: false, vorsteuerAbzug: true, reverseCharge, currency: "EUR" });
    expect(pruefe("ig_erwerb", "2020-08-01")).toBeNull();
    expect(pruefe("ig_erwerb", "2021-08-01")).toContain("nur der Regelsatz");
    expect(pruefe("eu", "2020-08-01")).toContain("nur der Regelsatz");
  });
});
