import { describe, expect, it } from "vitest";
import { mehrfachImMonat, type WeitereBeschaeftigung } from "./mehrfach.ts";

/* Beispiele mit Nummer aus den Geringfügigkeits-Richtlinien vom 5.1.2026; Geringfügigkeitsgrenze 2026: 603 € */

const GRENZE = 603_00;
const job = (
  arbeitgeber: string,
  art: WeitereBeschaeftigung["art"],
  entgelt: number,
  von = "2020-01-01",
  bis: string | null = null,
): WeitereBeschaeftigung => ({
  arbeitgeber,
  art,
  von,
  bis,
  entgelt,
  arbeitstage: null,
});
const oktober = (entgelt: number, weitere: WeitereBeschaeftigung[], eintritt = "2026-01-01") =>
  mehrfachImMonat({ entgelt, eintritt, austritt: null }, weitere, 2026, 10, GRENZE);

describe("Zusammenrechnung", () => {
  it("Beispiel 15a: zwei Minijobs mit zusammen 600 € bleiben Minijobs", () => {
    expect(oktober(320_00, [job("A", "minijob", 280_00)])).toMatchObject({ pflicht: false, andere: [280_00], arbeitgeber: ["A"] });
  });

  it("über der Grenze sind beide versicherungspflichtig", () => {
    const m = oktober(400_00, [job("A", "minijob", 280_00)]);
    expect(m).toMatchObject({ pflicht: true, ohneAv: false, andere: [280_00] });
    expect(m!.text).toContain("680,00");
  });

  it("Beispiel 19: der erste Minijob neben der Hauptbeschäftigung bleibt einer", () => {
    expect(oktober(600_00, [job("A", "haupt", 1800_00)])).toMatchObject({ pflicht: false, haupt: true, andere: [] });
  });

  it("Beispiel 20: der zweite zählt mit der Hauptbeschäftigung zusammen, ohne Arbeitslosenversicherung", () => {
    const weitere = [job("A", "haupt", 1200_00), job("B", "minijob", 400_00, "2026-01-01")];
    expect(oktober(310_00, weitere, "2026-10-01")).toMatchObject({ pflicht: true, ohneAv: true, andere: [1200_00] });
    // Aus Sicht von B, dem zuerst aufgenommenen
    expect(oktober(400_00, [job("A", "haupt", 1200_00), job("C", "minijob", 310_00, "2026-10-01")])).toMatchObject({ pflicht: false, andere: [] });
    // Aus Sicht von A zählt nur C mit, und das nicht in der Arbeitslosenversicherung
    expect(oktober(1200_00, [job("B", "minijob", 400_00), job("C", "minijob", 310_00, "2026-10-01")])).toMatchObject({ andere: [310_00], avAnders: true });
  });

  it("kurzfristige Beschäftigungen zählen nicht mit", () => {
    expect(oktober(600_00, [job("A", "kurzfristig", 1200_00, "2026-10-01", "2026-10-31")])).toMatchObject({ pflicht: false, andere: [] });
  });

  it("nur, was im Monat besteht; ein Teil des Monats anteilig", () => {
    expect(oktober(400_00, [job("A", "minijob", 280_00, "2026-01-01", "2026-09-30")])).toBeNull();
    expect(oktober(400_00, [job("A", "minijob", 300_00, "2026-10-17")])).toMatchObject({ andere: [300_00], imMonat: [150_00], ganzerMonat: false });
  });
});
