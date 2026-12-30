import { expect, it } from "vitest";
import { naechsteInventarnummer } from "./inventarnummer.ts";

it("zählt die höchste Nummer mit Vorsatz und führenden Nullen weiter", () => {
  expect(naechsteInventarnummer([])).toBe("0001");
  expect(naechsteInventarnummer(["Werkbank links"])).toBe("0001");
  expect(naechsteInventarnummer(["INV-0009", "INV-0002", "alt"])).toBe("INV-0010");
  expect(naechsteInventarnummer(["999"])).toBe("1000");
  expect(naechsteInventarnummer(["2026/12", "7"])).toBe("2026/13");
});
