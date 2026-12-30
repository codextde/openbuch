import { describe, expect, it } from "vitest";
import { form43, form43Anteile } from "./bwa.ts";
import { documentPosting } from "./document-posting.ts";
import { einzelunternehmenHinzurechnungen } from "./ertragsteuer-konten.ts";
import { computeEuer, type EuerPayment, euerToCsv } from "./euer.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { euerAusZeilen } from "./journal-euer.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type Kontenrahmen } from "./posting.ts";

/*
 * Bar über 10.000 € gezahlt (§ 4 Abs. 5 Satz 1 Nr. 14 EStG, BGBl. 2026 I Nr. 408; Zahlungen nach dem 9. Juli 2027): Die Ausgabe mindert
 * den Gewinn nicht, die Vorsteuer bleibt (§ 15 Abs. 1a UStG nennt § 4 Abs. 5 Satz 1 Nr. 1 bis 4 und 7 EStG). Von Hand: 12.000,00 € netto,
 * 2.280,00 € Umsatzsteuer.
 */

const KATEGORIE = "barzahlungNichtAbziehbar" as const;
const DATUM = "2027-08-02";
const T: InvoiceTotals = { net: 1_200_000, tax: 228_000, gross: 1_428_000, taxes: [{ rate: 1900, base: 1_200_000, tax: 228_000 }] };

describe.each(["SKR03", "SKR04"] as const)("Barzahlung über 10.000 € (%s)", (kr: Kontenrahmen) => {
  const konto = kr === "SKR03" ? "4652" : "6642";
  const zeilen = documentPosting(T, KATEGORIE, kr, "einzelunternehmen", "bank");

  it("bucht netto auf das Konto der Kategorie und zieht die Vorsteuer", () => {
    expect(EXPENSE_CATEGORIES[KATEGORIE][kr]).toBe(konto);
    expect(zeilen.find((l) => l.account === konto)).toMatchObject({ debit: 1_200_000 });
    expect(zeilen.find((l) => l.account === ACCOUNTS[kr].vorsteuer[1900])).toMatchObject({ debit: 228_000 });
  });

  it("EÜR: nur nachrichtlich, die Vorsteuer als Ausgabe; aus dem Journal dasselbe", () => {
    const zahlungen: EuerPayment[] = [
      { kind: "document", date: DATUM, paid: 714_000, totals: T, category: KATEGORIE },
      { kind: "document", date: "2027-09-01", paid: 714_000, totals: T, category: KATEGORIE, paidBefore: 714_000 },
    ];
    expect(computeEuer(2027, zahlungen.slice(0, 1)).barzahlungNichtAbziehbar).toBe(600_000);
    const euer = computeEuer(2027, zahlungen);
    expect(euer).toMatchObject({ barzahlungNichtAbziehbar: 1_200_000, geschenkeNichtAbziehbar: 0, gewerbesteuerNichtAbziehbar: 0, totalAusgaben: 228_000 });
    expect(euer.ausgaben.find((l) => l.key === `ausgabe:${KATEGORIE}`)).toBeUndefined();
    expect(euerToCsv(euer)).toContain("Barzahlungen über 10.000 € (nicht abziehbar, § 4 Abs. 5 Satz 1 Nr. 14 EStG)");
    expect(euerAusZeilen(kr, zeilen)).toMatchObject({ zeilen: { vorsteuer: 228_000 }, barzahlungNichtAbziehbar: 1_200_000 });
  });

  it("zählt bei der Hinzurechnung des bilanzierenden Betriebs voll mit", () => {
    expect(einzelunternehmenHinzurechnungen(kr, [{ account: konto, saldo: 1_200_000 }]).nichtAbziehbar).toBe(1_200_000);
  });

  it("BWA: als Kosten und gleich hoch in der Überleitung, Ergebnis wie die EÜR", () => {
    const quelle = { buchungId: "b", sourceType: "document", sourceId: "d", rechnungId: null, belegId: "d", konto: null, buchungsdatum: DATUM };
    const w = form43(form43Anteile({ datum: DATUM, kontenrahmen: kr, quelle, ...euerAusZeilen(kr, zeilen) }), { von: "2027-01-01", bis: "2027-12-31" });
    expect(w.nichtAbziehbar).toBe(1_200_000);
    expect(w.gewinnEuer).toBe(-228_000);
  });
});
