import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Blatt, DEFAULT_BLATT } from "@haben/core";
import { describe, expect, it } from "vitest";
import { blattGeaendert } from "./BlattAbschnitte.tsx";
import { BlattFelder } from "./BlattFelder.tsx";
import { BriefpapierRaender } from "./BriefpapierFelder.tsx";

const zeigen = (blatt: Partial<Blatt>, positions = true) =>
  renderToStaticMarkup(createElement(BlattFelder, { blatt: { ...DEFAULT_BLATT, ...blatt }, onChange: () => {}, error: () => undefined, positions }));

describe("Folgeseiten, Spalten und Schriftgrößen", () => {
  it("Pfeile gibt es nur, wohin die Spalte kann; „Pos.“ und der Betrag bleiben außen", () => {
    const pfeile = [...zeigen({}).matchAll(/aria-label="([^"]* weiter nach (?:links|rechts))"/g)].map((m) => m[1]);
    expect(pfeile).not.toContain("Art.-Nr. weiter nach links");
    expect(pfeile).toContain("Art.-Nr. weiter nach rechts");
    expect(pfeile).not.toContain("USt weiter nach rechts");
    expect(pfeile.some((name) => /^(Pos\.|Netto)/.test(name!))).toBe(false);
  });

  it("zeigt die Spalten in ihrer Reihenfolge und den eigenen Namen", () => {
    const html = zeigen({
      spaltenFolge: ["description", "itemNumber", "gtin", "quantity", "unitPrice", "discount", "vat"],
      spaltenNamen: { quantity: "Umfang" },
    });
    const namen = [...html.matchAll(/<li><label[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(namen).toEqual(["Pos.", "Beschreibung", "Art.-Nr.", "GTIN", "Menge", "Einzelpreis", "Rabatt", "USt", "Netto"]);
    expect(html).toContain('value="Umfang"');
  });

  it("neben einer Mahnung stehen keine Felder für Positionen", () => {
    const html = zeigen({}, false);
    expect(html).not.toContain("Spalten der Positionen");
    expect(html).not.toContain("Übertrag");
    expect(html).toContain("Belegart, Nummer und Kunde");
  });

  it("warnt, sobald die Anschrift nicht mehr ganz im Fenster steht", () => {
    const warnung = "nicht mehr ganz im Fenster";
    expect(zeigen({})).not.toContain(warnung);
    expect(zeigen({ anschriftLinks: 22, anschriftOben: 44 })).not.toContain(warnung);
    expect(zeigen({ anschriftLinks: 35 })).toContain(warnung);
    expect(zeigen({ anschriftOben: 50 })).toContain(warnung);
  });

  it("nennt einen zu großen Rand schon beim Tippen, einen zu kleinen erst beim Speichern", () => {
    const raender = (blatt: Partial<Blatt>) =>
      renderToStaticMarkup(createElement(BriefpapierRaender, { blatt: { ...DEFAULT_BLATT, ...blatt }, onChange: () => {}, error: () => undefined }));
    expect(raender({ textAb: 170 })).toContain("Höchstens 160\u00a0mm");
    expect(raender({ textAb: 9 })).not.toContain('aria-invalid="true"');
    expect(raender({ randUntenFolge: 60 })).toContain("Höchstens so viel wie auf der ersten Seite, 34\u00a0mm");
  });

  it("eine zurückgenommene Änderung ist keine mehr, auch bei Reihenfolge und Namen", () => {
    expect(blattGeaendert(DEFAULT_BLATT, undefined)).toBe(false);
    expect(blattGeaendert(DEFAULT_BLATT, { spaltenFolge: [...DEFAULT_BLATT.spaltenFolge], gtin: false })).toBe(false);
    expect(blattGeaendert(DEFAULT_BLATT, { spaltenFolge: [...DEFAULT_BLATT.spaltenFolge].reverse() })).toBe(true);
    expect(blattGeaendert(DEFAULT_BLATT, { spaltenNamen: { quantity: "Umfang" } })).toBe(true);
  });
});
