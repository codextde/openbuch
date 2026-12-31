import { fruehstueckJeSatz } from "@haben/core";
import { describe, expect, it } from "vitest";
import { neuePosition, type PositionState } from "../../routes/_app/belege/-beleg-positionen.ts";
import { fruehstueckHerausnehmen, zimmersatz } from "./fruehstueck.ts";

const position = (category: PositionState["category"], taxRate: 700 | 1900, net: number, mehr: Partial<PositionState> = {}): PositionState => ({
  ...neuePosition([], taxRate),
  ...{ category, taxRate, net, betrag: "" },
  ...mehr,
});
const kurz = (p: PositionState[] | string) => (typeof p === "string" ? p : p.map((x) => [x.category, x.taxRate, x.net, x.betrag]));

describe("fruehstueckHerausnehmen", () => {
  it("nimmt 70 zu 30 aus Zimmer und Servicepauschale; Netto je Satz bleibt", () => {
    const vorher = [position("uebernachtung", 700, 214_00), position("reisenebenkosten", 1900, 16_81)];
    const nachher = fruehstueckHerausnehmen(vorher, fruehstueckJeSatz(20_00, "geteilt"), "brutto") as PositionState[];
    expect(kurz(nachher)).toEqual([
      ["uebernachtung", 700, 200_92, "214,98"],
      ["eigeneVerpflegung", 700, 13_08, "14,00"],
      ["reisenebenkosten", 1900, 11_77, "14,01"],
      ["eigeneVerpflegung", 1900, 5_04, "6,00"],
    ]);
    const netto = (liste: readonly PositionState[], satz: number) => liste.filter((p) => p.taxRate === satz).reduce((s, p) => s + p.net!, 0);
    for (const satz of [700, 1900]) expect(netto(nachher, satz)).toBe(netto(vorher, satz));
  });

  it("gibt einer Position, die schon das Frühstück ist, nur die Kategorie", () => {
    const vorher = [position("uebernachtung", 700, 200_00), position("uebernachtung", 1900, 16_81, { description: "Frühstück", betrag: "20,00" })];
    expect(kurz(fruehstueckHerausnehmen(vorher, [{ taxRate: 1900, brutto: 20_00 }], "brutto"))).toEqual([
      ["uebernachtung", 700, 200_00, ""],
      ["eigeneVerpflegung", 1900, 16_81, "20,00"],
    ]);
  });

  it("sagt, zu welchem Satz der Betrag fehlt, und fasst andere Kategorien nicht an", () => {
    const vorher = [position("uebernachtung", 700, 200_00), position("software", 1900, 100_00)];
    expect(fruehstueckHerausnehmen(vorher, fruehstueckJeSatz(20_00, "geteilt"), "netto")).toBe(
      "Zu 19 % steht bei Übernachtung und Nebenkosten nicht so viel auf dem Beleg.",
    );
  });

  it("lässt eine Position mit Privatanteil in Ruhe und kennt den Satz des Zimmers", () => {
    const zimmer = position("uebernachtung", 700, 200_00);
    const anteil = position("privatentnahme", 700, 20_00, { parentKey: zimmer.key });
    expect(fruehstueckHerausnehmen([zimmer, anteil], [{ taxRate: 700, brutto: 5_60 }], "brutto")).toMatch(/^Zu 7 %/);
    expect(zimmersatz([position("uebernachtung", 1900, 10_00), zimmer])).toBe(700);
  });
});
