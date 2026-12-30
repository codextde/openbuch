import { describe, expect, it } from "vitest";
import { kategorieFehler, kategoriePosting, kategorieText, type KategorieAngabe } from "./direkt-kategorie.ts";
import { ossLeistungstagFehler } from "./oss-direkt.ts";

const angabe: KategorieAngabe = { kategorie: "oss_digital", steuersatz: 2000, oss: { land: "FR", leistungstag: "2026-07-10" } };

describe("Zahlung ohne Rechnung mit der Steuer des Ziellands", () => {
  it("bucht das Netto auf das Erlöskonto des One-Stop-Shop und die Steuer auf das Konto für andere EU-Länder", () => {
    expect(kategorieFehler(angabe, false)).toBeNull();
    expect(kategoriePosting(angabe, 1_200, "SKR04")).toMatchObject([
      { account: "1800", debit: 1_200 },
      { account: "4331", credit: 1_000, taxCode: "OSS" },
      { account: "3798", credit: 200, taxCode: "OSS" },
    ]);
    expect(kategorieText(angabe)).toBe("Erlöse Frankreich 20 %");
  });

  it("dreht die Seiten bei einer Erstattung", () => {
    expect(kategoriePosting(angabe, -1_200, "SKR03")).toMatchObject([
      { account: "1200", credit: 1_200 },
      { account: "8331", debit: 1_000 },
      { account: "1728", debit: 200 },
    ]);
  });

  it("verlangt Land, Leistungstag und einen Satz dieses Landes", () => {
    expect(kategorieFehler({ ...angabe, oss: null }, false)).toBe("Wähle das Land, dessen Umsatzsteuer gilt.");
    expect(kategorieFehler({ ...angabe, oss: { land: "FR", leistungstag: "" } }, false)).toBe("Gib das Leistungsdatum an.");
    expect(kategorieFehler({ ...angabe, steuersatz: 1900 }, false)).toContain("19 % gab es in Frankreich");
    expect(kategorieFehler({ ...angabe, oss: { land: "CH", leistungstag: "2026-07-10" } }, false)).toContain("gehört nicht zum One-Stop-Shop");
    expect(kategorieFehler(angabe, true)).toContain("Kleinunternehmer");
  });

  it("lässt die Zahlung vor der Leistung zu, aber nicht über das nächste Quartal hinaus", () => {
    expect(ossLeistungstagFehler("2026-10-02", "2026-09-30")).toBeNull();
    expect(ossLeistungstagFehler("2027-01-01", "2026-09-30")).toContain("zu weit");
  });
});
