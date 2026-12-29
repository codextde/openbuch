import { describe, expect, it } from "vitest";
import { intervallAus } from "./intervall.ts";

describe("Intervall aus früheren Belegen", () => {
  it.each([
    ["monatlich", ["2026-10-01", "2026-11-02", "2026-12-01"], "P1M"],
    ["monatlich, ein Beleg fehlt", ["2026-08-01", "2026-09-01", "2026-11-01", "2026-12-01"], "P1M"],
    ["vom Februar zum März", ["2026-02-01", "2026-03-01"], "P1M"],
    ["alle vier Wochen", ["2026-10-01", "2026-10-29", "2026-11-26"], "P4W"],
    ["vierteljährlich", ["2026-12-15", "2026-09-15", "2026-06-15"], "P3M"],
    ["jährlich", ["2025-03-04", "2026-03-11"], "P1Y"],
    ["wöchentlich", ["2026-12-01", "2026-12-08", "2026-12-15"], "P1W"],
  ])("%s", (_name, daten, erwartet) => {
    expect(intervallAus(daten)).toBe(erwartet);
  });

  it.each([
    ["ein einzelner Beleg", ["2026-12-01"]],
    ["zwei am selben Tag", ["2026-12-01", "2026-12-01"]],
    ["kein üblicher Abstand", ["2026-01-01", "2026-05-10"]],
  ])("kein Vorschlag: %s", (_name, daten) => {
    expect(intervallAus(daten)).toBeNull();
  });
});
