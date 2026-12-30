import { describe, expect, it } from "vitest";
import { form43, form43Anteile } from "../bwa.ts";
import { documentPosting } from "../document-posting.ts";
import { einzelunternehmenHinzurechnungen } from "../ertragsteuer-konten.ts";
import type { InvoiceTotals } from "../invoice.ts";
import { euerAusZeilen, ohneEuerZeile } from "../journal-euer.ts";
import { zahlungsAnteil } from "../journal-euer-zahlung.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type Kontenrahmen, type PostingLine } from "../posting.ts";
import { barausgabeHinweis, barSumme, barzahlungUmbuchung } from "./barzahlung.ts";

/* Bar über 10.000 € gezahlt (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Von Hand: 12.000,00 € netto, 2.280,00 € Umsatzsteuer; der halbe Betrag 6.000,00 € und 1.140,00 €. */

const T: InvoiceTotals = { net: 1_200_000, tax: 228_000, gross: 1_428_000, taxes: [{ rate: 1900, base: 1_200_000, tax: 228_000 }] };

describe.each(["SKR03", "SKR04"] as const)("Umbuchung einer Barzahlung über 10.000 € (%s)", (kr: Kontenrahmen) => {
  const ziel = kr === "SKR03" ? "4652" : "6642";
  const material = EXPENSE_CATEGORIES.rohstoffe[kr];
  const beleg = documentPosting(T, "rohstoffe", kr, "einzelunternehmen", "bank");

  it("bucht den Aufwand netto um, die Vorsteuer bleibt", () => {
    expect(barzahlungUmbuchung(kr, beleg, { brutto: 1_428_000, bezahlt: 1_428_000 })).toEqual([
      { account: ziel, debit: 1_200_000, credit: 0, taxCode: null, kost1: null, kost2: null },
      { account: material, debit: 0, credit: 1_200_000, taxCode: null, kost1: null, kost2: null },
    ]);
  });

  it("bucht bei Teilzahlungen nur den bar gezahlten Teil um, zusammen genau den Aufwand", () => {
    const teil = (bezahlt: number, schon: PostingLine[] = []) => barzahlungUmbuchung(kr, beleg, { brutto: 1_428_000, bezahlt }, schon);
    expect(teil(714_000)[0]!.debit).toBe(600_000);
    // 11.000,00 € brutto: 1.756,30 € Umsatzsteuer, 9.243,70 € netto
    const erste = teil(1_100_000);
    expect(erste[0]!.debit).toBe(924_370);
    expect(teil(1_428_000, erste)[0]!.debit).toBe(1_200_000 - 924_370);
    // Ist alles umgebucht, bleibt nichts zu tun
    expect(teil(1_428_000, teil(1_428_000))).toEqual([]);
  });

  it("wirkt in der EÜR mit der Zahlung zusammen: nichts als Ausgabe, der Betrag nachrichtlich", () => {
    const zeilen = barzahlungUmbuchung(kr, beleg, { brutto: 1_428_000, bezahlt: 1_100_000 });
    const ohneOffen = beleg.filter((z) => z.account !== ACCOUNTS[kr].verbindlichkeiten);
    const zahlung = euerAusZeilen(kr, zahlungsAnteil(kr, ohneOffen, -1_428_000, -1_100_000));
    const beides = euerAusZeilen(kr, zeilen, "barzahlung", zahlung);
    expect(beides).toMatchObject({ zeilen: { "ausgabe:rohstoffe": 0, vorsteuer: 175_630 }, barzahlungNichtAbziehbar: 924_370 });
    expect(einzelunternehmenHinzurechnungen(kr, [{ account: ziel, saldo: 924_370 }]).nichtAbziehbar).toBe(924_370);
  });

  it("lässt andere Buchungen auf dem Konto ohne den neuen Namen", () => {
    expect(euerAusZeilen(kr, [{ account: ziel, debit: 5_000, credit: 0, taxCode: null }]).barzahlungNichtAbziehbar).toBe(0);
    expect(ohneEuerZeile(kr, ziel)).toBe(true);
  });

  it("lässt Anlagen, Entnahmen und schon nicht abziehbare Geschenke stehen und behält die Kostenstelle", () => {
    const zeile = (account: string, debit: number, kost1: string | null = null) => ({ account, debit, credit: 0, taxCode: null, kost1 });
    const gemischt = [
      zeile(material, 400_000, "A"),
      zeile(material, 300_000, "B"),
      zeile(EXPENSE_CATEGORIES.anlage[kr], 500_000),
      zeile(ACCOUNTS[kr].privatentnahmen, 100_000),
      zeile(EXPENSE_CATEGORIES.geschenkeNichtAbziehbar[kr], 50_000),
      { account: ACCOUNTS[kr].verbindlichkeiten, debit: 0, credit: 1_350_000, taxCode: null },
    ];
    const lines = barzahlungUmbuchung(kr, gemischt, { brutto: 1_350_000, bezahlt: 1_350_000 });
    expect(lines.map((l) => [l.account, l.debit - l.credit, l.kost1])).toEqual([
      [ziel, 400_000, "A"],
      [ziel, 300_000, "B"],
      [material, -400_000, "A"],
      [material, -300_000, "B"],
    ]);
  });

  it("BWA: bleibt Kosten und steht gleich hoch in der Überleitung", () => {
    const quelle = { buchungId: "b", sourceType: "manuell", sourceId: "m", rechnungId: null, belegId: null, konto: null, buchungsdatum: "2027-08-02" };
    const summe = euerAusZeilen(kr, barzahlungUmbuchung(kr, beleg, { brutto: 1_428_000, bezahlt: 1_428_000 }), "barzahlung");
    const w = form43(form43Anteile({ datum: "2027-08-02", kontenrahmen: kr, quelle, ...summe }), { von: "2027-01-01", bis: "2027-12-31" });
    expect(w).toMatchObject({ summeKosten: 0, ergebnis: 0, nichtAbziehbar: 1_200_000, gewinnEuer: 1_200_000 });
  });
});

describe("Hinweis an einer Barausgabe", () => {
  const hinweis = (summe: number, datum = "2027-07-10", anlage = false) => barausgabeHinweis({ summe, datum, anlage });

  it("kommt ab 10.000,01 € und führt erst ab dem 10. Juli 2027 zur Umbuchung", () => {
    expect(hinweis(1_000_000)).toBeNull();
    expect(hinweis(1_000_001)).toMatch(/mindert den Gewinn nicht .*Buch sie am Beleg um/);
    expect(hinweis(1_000_001, "2027-07-09")).toMatch(/^Ab dem 10\. Juli 2027/);
    expect(hinweis(1_000_001, "2027-07-09")).not.toContain("Gewinn");
  });

  it("lässt eine Anlage eine Anlage bleiben", () => {
    expect(hinweis(1_200_000, "2027-08-02", true)).toMatch(/bleibt eine Anlage/);
    expect(hinweis(1_200_000, "2027-08-02", true)).not.toContain("Buch sie");
  });

  it("zählt Teile desselben Belegs zusammen, vor und nach dem Stichtag getrennt", () => {
    const bisher = [
      { datum: "2027-07-09", betrag: 600_000 },
      { datum: "2027-07-10", betrag: 500_000 },
    ];
    expect(barSumme(bisher, "2027-08-01", 600_000)).toBe(1_100_000);
    expect(barSumme(bisher, "2027-07-01", 100_000)).toBe(700_000);
  });
});
