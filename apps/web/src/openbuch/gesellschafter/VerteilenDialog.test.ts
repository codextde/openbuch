import { expect, it, vi } from "vitest";
import { guthaben } from "./VerteilenDialog.tsx";

vi.mock("../../server/functions/gesellschafter-kapital.ts", () => ({ verteileKapitalFn: vi.fn() }));

it("zieht Verluste und ausstehende Einlagen vom Anfangskapital ab, mit oder ohne Minus", () => {
  expect(guthaben("fest", "10.000,00")).toBe(1_000_000);
  expect(guthaben("darlehen", "-500")).toBe(-50_000);
  expect([guthaben("verlust", "2.500"), guthaben("ausstehend", "-2.500")]).toEqual([-250_000, -250_000]);
  expect([guthaben("verlust", ""), guthaben("verlust", "viel")]).toEqual([0, null]);
});
