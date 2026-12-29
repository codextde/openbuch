import { describe, expect, it } from "vitest";
import { kategorieFehler, kategoriePosting, kategorieText } from "./direkt-kategorie.ts";
import { ebilanzPosition } from "./ebilanz.ts";
import { foerderungFehler } from "./foerderung.ts";
import { postenForSaldo } from "./hgb.ts";
import { euerZuordnung } from "./journal-euer.ts";

/* Investitionszuschuss und Investitionszulage: Konten nach dem DATEV-Kontenrahmen 2026, ohne Umsatzsteuer */
describe.each([
  ["SKR03", "2743", "2744", "1200"],
  ["SKR04", "4975", "4980", "1800"],
] as const)("Förderung in %s", (kr, zuschuss, zulage, bank) => {
  it("bucht Bank an das Ertragskonto, ohne Steuerschlüssel", () => {
    for (const [kategorie, konto] of [
      ["investitionszuschuss", zuschuss],
      ["investitionszulage", zulage],
    ] as const)
      expect(kategoriePosting({ kategorie, steuersatz: 0 }, 5_000_00, kr)).toEqual([
        { account: bank, debit: 5_000_00, credit: 0, taxCode: null },
        { account: konto, debit: 0, credit: 5_000_00, taxCode: null },
      ]);
    expect(kategorieFehler({ kategorie: "investitionszuschuss", steuersatz: 1900 }, false)).toMatch(/keine Umsatzsteuer/);
    expect(kategorieText({ kategorie: "investitionszuschuss", steuersatz: 0 })).toBe("Investitionszuschuss (steuerpflichtig)");
  });

  it("EÜR: Zuschuss in Zeile 16, bei Kleinunternehmern Zeile 12; die Zulage hat keine Zeile und ist gesperrt", () => {
    expect(euerZuordnung(kr, zuschuss)).toBe("einnahmenSteuerfrei");
    expect(euerZuordnung(kr, zuschuss, "sonst", true)).toBe("einnahmenKleinunternehmer");
    expect(euerZuordnung(kr, zulage)).toBeNull();
    expect(foerderungFehler("investitionszulage", "euer")).toMatch(/Zeile 79/);
    expect(foerderungFehler("investitionszulage", "bilanz")).toBeNull();
    expect(foerderungFehler("investitionszuschuss", "euer")).toBeNull();
  });

  it("GuV: sonstige betriebliche Erträge; E-Bilanz: Zuschüsse und Zulagen", () => {
    for (const konto of [zuschuss, zulage]) expect(postenForSaldo(kr, konto, -100)).toBe("sonstigeErtraege");
    expect(ebilanzPosition(kr, zuschuss, -100)).toBe("is.netIncome.regular.operatingTC.otherOpRevenue.subsidies.other");
    expect(ebilanzPosition(kr, zulage, -100)).toBe("is.netIncome.regular.operatingTC.otherOpRevenue.subsidies.taxExempt");
  });
});
