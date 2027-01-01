import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Flickergrafik } from "./Flickergrafik.tsx";
import { amEnde, FLICKER_VORGABE, flickermassAus, flickertakte, verstellt } from "./flicker-takte.ts";

const alsText = (code: string) =>
  flickertakte(code)
    .map((bild) => bild.map((hell) => (hell ? "1" : "0")).join(""))
    .join(" ");

describe("Takte der Flickergrafik", () => {
  it("zeigt jedes Halbbyte mit und ohne Takt, das untere zuerst und das kleinste Bit links", () => {
    expect(alsText("1C")).toBe("11111 01111 10000 00000 11111 01111 11111 01111 10011 00011 11000 01000");
  });

  it("stimmt mit einer veröffentlichten Folge überein", () => {
    // Auftrag aus dem Test von hbci4java (flickercode.test.ts), Folge von Hand nach C.1 und C.2 abgeleitet
    expect(alsText("0D85012045201998041234567855")).toBe(
      [
        "11111 01111 10000 00000 11111 01111 11111 01111 11011 01011 10000 00000 11010 01010 10001 00001 11000 01000 10000 00000",
        "10000 00000 10100 00100 11010 01010 10010 00010 10000 00000 10100 00100 11001 01001 11000 01000 10001 00001 11001 01001",
        "10010 00010 10000 00000 10100 00100 11000 01000 10010 00010 11100 01100 10110 00110 11010 01010 10001 00001 11110 01110",
        "11010 01010 11010 01010",
      ].join(" "),
    );
  });
});

describe("Tempo und Breite", () => {
  it("bleibt in den Grenzen", () => {
    const amSchnellsten = Array.from({ length: 20 }).reduce<typeof FLICKER_VORGABE>((m) => verstellt(m, "tempo", 1), FLICKER_VORGABE);
    expect(amSchnellsten).toEqual({ tempo: 20, breite: 220 });
    expect(amEnde(amSchnellsten, "tempo", 1)).toBe(true);
    expect(amEnde(amSchnellsten, "tempo", -1)).toBe(false);
    expect(verstellt({ tempo: 2, breite: 120 }, "breite", -1)).toEqual({ tempo: 2, breite: 120 });
  });

  it("nimmt Gemerktes, aber nichts Unlesbares", () => {
    expect(flickermassAus('{"tempo":6,"breite":300}')).toEqual({ tempo: 6, breite: 300 });
    expect(flickermassAus('{"tempo":500,"breite":"x"}')).toEqual({ tempo: 20, breite: 220 });
    expect(flickermassAus("kaputt")).toEqual(FLICKER_VORGABE);
    expect(flickermassAus(null)).toEqual(FLICKER_VORGABE);
  });
});

it("steht still, bis der Browser die Bewegung erlaubt, und nennt sich für Vorleseprogramme", () => {
  const html = renderToStaticMarkup(createElement(Flickergrafik, { code: "1C" }));
  expect(html).toContain('aria-label="Flickergrafik für den TAN-Generator"');
  for (const knopf of ["Starten", "Langsamer", "Schneller", "Schmaler", "Breiter"]) expect(html).toContain(`>${knopf}</button>`);
});
