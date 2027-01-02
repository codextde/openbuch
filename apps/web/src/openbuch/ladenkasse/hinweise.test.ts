import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const heute = { tag: "2027-07-10" };
vi.mock("../../lib/heute.ts", () => ({ useHeute: () => heute.tag }));

const { Bargeldgrenze } = await import("./Bezahlen.tsx");
const { NachtragFeld, nachtragAus } = await import("./NachtragFeld.tsx");

describe("Hinweise beim Kassieren", () => {
  it("nennt ab 10.000 € die Grenze für Bargeld, vor dem 10. Juli 2027 als Ankündigung", () => {
    const grenze = (betrag: number) => renderToStaticMarkup(createElement(Bargeldgrenze, { betrag }));
    expect(grenze(10_000_00)).toBe("");
    expect(grenze(12_000_00)).toContain("nicht mehr bar");
    heute.tag = "2027-01-04";
    expect(grenze(12_000_00)).toContain("Ab dem 10. Juli 2027");
  });

  it("fragt nur bei einem Datum vor der Ladenkasse nach dem Grund", () => {
    const feld = (datum: string, ladenkasse: { name: string; seit: string } | null = { name: "Tresen", seit: "2027-01-04" }) =>
      renderToStaticMarkup(createElement(NachtragFeld, { ladenkasse, datum }));
    expect(feld("2027-01-03")).toContain("Warum trägst du das erst jetzt ein?");
    for (const ohne of [feld("2027-01-04"), feld(""), feld("2027-01-03", null)]) expect(ohne).toBe("");
    const form = new FormData();
    expect(nachtragAus(form)).toBe("");
    form.set("nachtrag", " Zettel gefunden ");
    expect(nachtragAus(form)).toBe("Zettel gefunden");
  });
});
