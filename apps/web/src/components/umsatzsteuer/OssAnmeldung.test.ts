import { describe, expect, it } from "vitest";
import { abmeldungHinweis, naechstesEnde } from "./OssAnmeldung.tsx";

// BZSt: Abmeldung mindestens 15 Tage vor dem Quartal, ab dem man nicht mehr teilnimmt
describe("Abmeldung vom One-Stop-Shop", () => {
  it("nennt den letzten Tag für die Abmeldung, 15 Tage vor dem neuen Quartal", () => {
    expect(abmeldungHinweis("2026-12-31", "2026-12-16")).toBe("Melde dich beim BZSt spätestens am 16.12.2026 ab, 15 Tage vor dem neuen Quartal.");
    expect(abmeldungHinweis("2026-12-31", "2026-12-17")).toBe("Zum 31.12.2026 ging die Abmeldung beim BZSt nur bis zum 16.12.2026.");
  });

  it("schlägt das nächste Quartalsende vor, zu dem die Abmeldung noch reicht", () => {
    expect(naechstesEnde("2026-12-16")).toBe("2026-12-31");
    expect(naechstesEnde("2026-12-17")).toBe("2027-03-31");
  });
});
