import { expect, it } from "vitest";
import { abgabefristMitBeratung } from "./fristen-beratung.ts";

it("nennt die Frist für Erklärungen der Steuerberatung (§ 149 Abs. 3 AO, Art. 97 § 36 EGAO)", () => {
  // 31. Mai 2025 ist ein Samstag
  expect(abgabefristMitBeratung(2023, "BY")).toBe("2025-06-02");
  expect(abgabefristMitBeratung(2024, "BY")).toBe("2026-04-30");
  // 28. Februar 2027 ist ein Sonntag
  expect(abgabefristMitBeratung(2025, "BY")).toBe("2027-03-01");
  expect(abgabefristMitBeratung(2026, "BY")).toBe("2028-02-29");
});
