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
