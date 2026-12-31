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

  it("eine Ausbildung ist auch unter der Grenze kein Minijob: Der erste Minijob daneben bleibt außen vor", () => {
    const azubi = (weitere: WeitereBeschaeftigung[]) =>
      mehrfachImMonat({ entgelt: 500_00, eintritt: "2026-08-01", austritt: null, ausbildung: true }, weitere, 2026, 10, GRENZE);
    expect(azubi([job("A", "minijob", 300_00)])).toMatchObject({ pflicht: false, ohneAv: false, andere: [] });
    expect(azubi([job("A", "minijob", 300_00), job("B", "minijob", 200_00, "2026-09-01")])).toMatchObject({ andere: [200_00], avAnders: true });
  });

  it("kurzfristige Beschäftigungen zählen nicht mit", () => {
    expect(oktober(600_00, [job("A", "kurzfristig", 1200_00, "2026-10-01", "2026-10-31")])).toMatchObject({ pflicht: false, andere: [] });
  });

  it("nur, was im Monat besteht; ein Teil des Monats anteilig", () => {
    expect(oktober(400_00, [job("A", "minijob", 280_00, "2026-01-01", "2026-09-30")])).toBeNull();
    expect(oktober(400_00, [job("A", "minijob", 300_00, "2026-10-17")])).toMatchObject({ andere: [300_00], imMonat: [150_00], ganzerMonat: false });
  });
});

describe("Wechsel im Monat (B 2.2.2.1)", () => {
  it("löst ein Minijob den anderen ab, zählen beide nicht zusammen", () => {
    const m = oktober(300_00, [job("A", "minijob", 280_00, "2026-01-01", "2026-10-15"), job("B", "minijob", 290_00, "2026-10-16")]);
    // 300 + 280 und 300 + 290 bleiben unter 603 €, erst alle drei zusammen lägen darüber
    expect(m).toMatchObject({ pflicht: false, andere: [290_00], arbeitgeber: ["A", "B"] });
    expect(m!.nichtRechenbar).toBeUndefined();
    // Überschneiden sie sich an einem Tag, sind es an ihm 870 €
    const mitTag = oktober(300_00, [job("A", "minijob", 280_00, "2026-01-01", "2026-10-16"), job("B", "minijob", 290_00, "2026-10-16")]);
    expect(mitTag).toMatchObject({ pflicht: true, nichtRechenbar: expect.stringContaining("ab dem 16.10.2026 gilt") });
  });

  it("wechselt die Versicherungspflicht mitten im Monat, rechnet OpenBuch ihn nicht", () => {
    expect(oktober(400_00, [job("A", "minijob", 280_00, "2026-10-17")])!.nichtRechenbar).toContain("680,00");
    expect(oktober(400_00, [job("A", "minijob", 280_00, "2026-10-01")])!.nichtRechenbar).toBeUndefined();
    expect(oktober(400_00, [job("A", "minijob", 280_00, "2026-01-01", "2026-10-16")])!.nichtRechenbar).toContain(
      "17.10.2026 gilt: Diese Beschäftigung zählt allein.",
    );
  });

  it("nacheinander zählen Minijobs zusammen, die in diesem Monat beginnen und enden", () => {
    const eigene = { entgelt: 400_00, eintritt: "2026-10-15", austritt: "2026-10-28" };
    const davor = job("A", "minijob", 350_00, "2026-10-01", "2026-10-09");
    expect(mehrfachImMonat(eigene, [davor], 2026, 10, GRENZE)).toMatchObject({ pflicht: true, andere: [350_00] });
    expect(mehrfachImMonat({ ...eigene, austritt: "2026-11-05" }, [davor], 2026, 10, GRENZE)).toBeNull();
  });

  it("endet der erste Minijob neben der Hauptbeschäftigung, tritt der zweite an seine Stelle", () => {
    const m = oktober(1200_00, [job("B", "minijob", 400_00, "2025-01-01", "2026-10-15"), job("C", "minijob", 310_00, "2026-02-01")]);
    expect(m).toMatchObject({ andere: [310_00], imMonat: [155_00], ganzerMonat: false, avAnders: true });
  });
});

describe("Hauptbeschäftigung über der Jahresarbeitsentgeltgrenze (B 2.2.2.2)", () => {
  const haupt = (kvFrei: boolean | null): WeitereBeschaeftigung => ({ ...job("A", "haupt", 7000_00), kvFrei });
  const [b, c] = [job("B", "minijob", 300_00, "2026-07-01"), job("C", "minijob", 300_00, "2026-09-01")];

  it("Beispiel 25: Der zweite Minijob hätte zwei Einzugsstellen", () => {
    const m = oktober(300_00, [haupt(true), b], "2026-09-01")!;
    expect(m.nichtRechenbar).toContain("0100");
    expect(m.nichtRechenbar).toContain("6000");
    expect(oktober(300_00, [haupt(false), b], "2026-09-01")!.nichtRechenbar).toBeUndefined();
    // Der erste bleibt ein gewöhnlicher Minijob
    const erster = oktober(300_00, [haupt(true), c], "2026-07-01")!;
    expect([erster.pflicht, erster.nichtRechenbar]).toEqual([false, undefined]);
  });

  it("fragt nach, solange es nicht eingetragen ist und es darauf ankommt", () => {
    expect(oktober(300_00, [haupt(null), b], "2026-09-01")!.nichtRechenbar).toContain("pflichtig oder frei");
    expect(oktober(300_00, [haupt(null)], "2026-09-01")!.nichtRechenbar).toBeUndefined();
    expect(oktober(300_00, [haupt(null), c], "2026-07-01")!.nichtRechenbar).toBeUndefined();
    expect(oktober(300_00, [job("A", "haupt", 6450_00), b], "2026-09-01")!.nichtRechenbar).toBeUndefined();
  });

  it("Beispiel 26: Über der Grenze zahlen alle Arbeitgeber anteilige Zuschüsse", () => {
    const weitere = [haupt(true), { ...c, entgelt: 500_00 }];
    expect(oktober(600_00, weitere, "2026-07-01")!.nichtRechenbar).toContain("1.100,00");
  });

  it("aus Sicht der Hauptbeschäftigung zählt der zweite Minijob nicht in der Krankenversicherung mit", () => {
    const eigene = { entgelt: 7000_00, eintritt: "2020-01-01", austritt: null };
    const a = (kvFrei: boolean, weitere = [b, c]) => mehrfachImMonat({ ...eigene, kvFrei }, weitere, 2026, 10, GRENZE)!;
    expect(a(true)).toMatchObject({ andere: [300_00], kvAllein: true });
    expect(a(false).kvAllein).toBeUndefined();
    expect(a(true, [b, { ...c, entgelt: 500_00 }]).nichtRechenbar).toContain("anteilige Zuschüsse");
    expect(a(false, [haupt(true)]).nichtRechenbar).toContain("freiwillig oder privat");
  });
});
