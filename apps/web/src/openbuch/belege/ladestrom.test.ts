import { describe, expect, it } from "vitest";
import { ladestrom, ladestromText } from "./ladestrom.ts";

const leer = { zaehlerAnfang: "", zaehlerEnde: "", kwh: "", centJeKwh: "" };

describe("Ladestrom", () => {
  it("rechnet Menge mal Preis und rundet kaufmännisch auf Cent", () => {
    expect(ladestrom({ ...leer, kwh: "123,45", centJeKwh: "32,5" })).toEqual({ menge: 123_450, preis: 325_000, betrag: 4012 });
    expect(ladestrom({ ...leer, kwh: "1", centJeKwh: "0,5" })?.betrag).toBe(1);
  });

  it("nimmt den Unterschied zweier Zählerstände, die eigene Menge geht vor", () => {
    expect(ladestrom({ ...leer, zaehlerAnfang: "1.200", zaehlerEnde: "1.450,5", centJeKwh: "30" })).toMatchObject({ menge: 250_500, betrag: 7515 });
    expect(ladestrom({ zaehlerAnfang: "1200", zaehlerEnde: "1450", kwh: "10", centJeKwh: "30" })?.menge).toBe(10_000);
  });

  it.each([
    ["ohne Preis", { ...leer, kwh: "10" }],
    ["ohne Menge", { ...leer, centJeKwh: "30" }],
    ["mit nur einem Zählerstand", { ...leer, zaehlerAnfang: "10", centJeKwh: "30" }],
    ["mit rückwärts laufendem Zähler", { ...leer, zaehlerAnfang: "20", zaehlerEnde: "10", centJeKwh: "30" }],
    ["mit Punkt als Komma", { ...leer, kwh: "10.5", centJeKwh: "30" }],
    ["mit null", { ...leer, kwh: "0", centJeKwh: "30" }],
  ])("liefert nichts %s", (_, eingabe) => {
    expect(ladestrom(eingabe)).toBeNull();
  });

  it("schreibt Zählerstand, Menge und Preis für den Beleg aus", () => {
    const eingabe = { ...leer, zaehlerAnfang: "1200", zaehlerEnde: "1450,5", centJeKwh: "32,75" };
    expect(ladestromText(eingabe, ladestrom(eingabe)!)).toEqual({ zaehler: "1200 bis 1450,5 kWh", menge: "250,5 kWh", preis: "32,75 ct" });
  });
});
