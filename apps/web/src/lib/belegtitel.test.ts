import { describe, expect, it } from "vitest";
import { nenntRechnung, TITEL_VORSCHLAEGE, titelProblem } from "./belegtitel.ts";

describe("Eigener Titel eines Belegs", () => {
  it("nimmt jeden Vorschlag und keinen Titel", () => {
    for (const art of ["rechnung", "angebot"] as const) for (const titel of [...TITEL_VORSCHLAEGE[art], "", null]) expect(titelProblem(art, titel)).toBeNull();
  });

  it("ein Angebot heißt nicht Rechnung, außer Proforma-Rechnung", () => {
    expect(titelProblem("angebot", "Rechnung")).toContain("§ 14c UStG");
    expect(titelProblem("angebot", "Invoice")).toContain("§ 14c UStG");
    expect(titelProblem("angebot", "Pro-forma-Rechnung")).toBeNull();
  });

  it.each(["angebot", "auftragsbestaetigung", "lieferschein"] as const)("%s heißt wie keine Abrechnung, in welcher Schreibweise auch immer", (art) => {
    const verboten = [
      ...TITEL_VORSCHLAEGE.rechnung,
      ...["Faktura", "Quittung", "Kostennote", "Gebührennote", "Bill", "Facture", "Zahlungsaufforderung", "Rechnung", "Invoice"],
      ...["HONORAR-NOTE", "Honorar Note", "Gebuehrennote", "Gebuhrennote", "Schlussfaktura", "Fattura", "Final Bill", "Rech-nung", "Kosten–Note"],
    ];
    for (const titel of verboten) expect(titelProblem(art, titel), titel).toContain("§ 14c UStG");
  });

  it("was Ware oder Arbeit begleitet, geht weiter", () => {
    const erlaubt = [
      ...TITEL_VORSCHLAEGE.lieferschein,
      "Waybill",
      "Bill of Lading",
      "Manufaktur-Lieferschein",
      "Delivery receipt",
      "Manufacturer’s certificate",
    ];
    for (const titel of erlaubt) expect(titelProblem("lieferschein", titel), titel).toBeNull();
    for (const titel of [...TITEL_VORSCHLAEGE.auftragsbestaetigung, "Order acknowledgement"])
      expect(titelProblem("auftragsbestaetigung", titel), titel).toBeNull();
  });

  it("nennt die Gutschrift auch mit Bindestrich", () => {
    for (const art of ["rechnung", "auftragsbestaetigung", "lieferschein"] as const)
      for (const titel of ["Credit-Note", "CREDIT NOTE", "Self-Bill", "Gut-schrift"]) expect(titelProblem(art, titel), titel).toContain("Gutschrift");
  });

  it("eine Rechnung heißt nicht Gutschrift und nicht Proforma", () => {
    expect(titelProblem("rechnung", "Gutschrift")).toContain("§ 14 Abs. 4 Nr. 10 UStG");
    expect(titelProblem("rechnung", "Credit Note")).toContain("Gutschrift");
    expect(titelProblem("rechnung", "Proforma-Rechnung")).toContain("Angebot");
  });

  it("erkennt die Rechnung am Titel", () => {
    expect(nenntRechnung("Honorarrechnung")).toBe(true);
    expect(nenntRechnung("Honorarnote")).toBe(false);
  });
});
