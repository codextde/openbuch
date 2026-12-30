import { describe, expect, it } from "vitest";
import { pdfData } from "../pdf.ts";
import { sampleDocument } from "../samples.ts";
import type { InvoiceDocument } from "../types.ts";

const ohneNbsp = (wert: unknown) => JSON.stringify(wert).replaceAll("\u00a0", " ");

describe("Sicherheitseinbehalt auf dem Blatt", () => {
  const mit = (amount: number | "alles", mehr: Partial<InvoiceDocument> = {}) => {
    const doc = { ...sampleDocument(), paymentLink: { vorlage: "https://pay.example/{betrag}", text: "" }, ...mehr };
    return pdfData({ ...doc, retention: { percent: 500, amount: amount === "alles" ? doc.totals.gross : amount, dueDate: "2031-08-31" } });
  };

  it("nennt Einbehalt und fälligen Teil", () => {
    const { totals, payment, qr } = mit(100_00);
    expect(totals.euroTax?.rows.map((r) => r.label)).toEqual(["Einbehalt", "Jetzt zu zahlen"]);
    expect(payment).toContain("der Sicherheitseinbehalt von");
    expect(qr).not.toBeNull();
  });

  it("fordert keine 0,00 €, wenn nur der Einbehalt offen ist: kein GiroCode, kein Zahlungslink, kein früher Tag", () => {
    const blatt = mit("alles", { paymentText: "Bitte zahlen Sie bis zum 16.10.2026." });
    expect(blatt.totals.euroTax?.rows.map((r) => r.label)).toEqual(["Einbehalt"]);
    expect(ohneNbsp(blatt)).not.toMatch(/"0,00 €"| 0,00 €/);
    expect(ohneNbsp(blatt.payment)).toMatch(/^"Offen bleibt nur der Sicherheitseinbehalt von [\d.,]+ €; er ist am 31\.08\.2031 fällig\."$/);
    expect({ qr: blatt.qr, link: blatt.paymentLink }).toEqual({ qr: null, link: null });
    expect(ohneNbsp(mit("alles", { language: "en" }).payment)).toContain("Only the security retention of");
  });
});
