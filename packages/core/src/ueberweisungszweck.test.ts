import { describe, expect, it } from "vitest";
import { ueberweisungsPlatzhalter, zweckAusfuellen } from "./ueberweisungszweck.ts";

describe("Platzhalter im Verwendungszweck", () => {
  it("setzt Monat, Vormonat, Quartal und Jahr zum Fälligkeitstag ein, heute zum heutigen Tag", () => {
    expect(zweckAusfuellen("Miete {monat}", "2027-01-03", "2026-12-29")).toBe("Miete Januar 2027");
    expect(zweckAusfuellen("Abschlag {vormonat}, {quartal}", "2027-01-03", "2026-12-29")).toBe("Abschlag Dezember 2026, 1. Quartal 2027");
    expect(zweckAusfuellen("{jahr} vom {heute}", "2027-01-03", "2026-12-29")).toBe("2027 vom 29.12.2026");
  });

  it("nimmt auch Großbuchstaben in runden Klammern und lässt anderes stehen", () => {
    expect(zweckAusfuellen("Miete (MONAT) (EG) {kunde}", "2026-03-31", "2026-03-30")).toBe("Miete März 2026 (EG) {kunde}");
    expect(zweckAusfuellen("{constructor}", "2026-03-31", "2026-03-30")).toBe("{constructor}");
  });

  it("nennt zu jedem Platzhalter seinen Wert", () => {
    expect(ueberweisungsPlatzhalter("2026-12-29", "2026-12-29").map((p) => `${p.zeichen}=${p.wert}`)).toEqual([
      "{monat}=Dezember 2026",
      "{vormonat}=November 2026",
      "{quartal}=4. Quartal 2026",
      "{jahr}=2026",
      "{heute}=29.12.2026",
    ]);
  });
});
