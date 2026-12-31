import { describe, expect, it } from "vitest";
import { ERWEITERUNGEN, erweiterungPasst, KATEGORIEN } from "./katalog.ts";

const treffer = (suche: string) => ERWEITERUNGEN.filter((e) => erweiterungPasst(e, suche)).map((e) => e.id);

describe("Erweiterungen", () => {
  it("nennt jede Verbindung einmal und füllt jede Kategorie", () => {
    const ids = ERWEITERUNGEN.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["etsy", "ebay", "amazon", "paypal", "stripe", "googleplay", "appstore", "n8n", "paperless", "kimai", "carddav", "mcp"])
      expect(ids).toContain(id);
    expect(new Set(ERWEITERUNGEN.map((e) => e.kategorie))).toEqual(new Set(Object.keys(KATEGORIEN)));
  });

  it("findet nach Name, Zweck, Kategorie und Fachwort, alle Wörter müssen passen", () => {
    expect(treffer("")).toHaveLength(ERWEITERUNGEN.length);
    expect(treffer("  SHOPIFY ")).toEqual(["shopify"]);
    expect(treffer("nextcloud")).toEqual(["webdav"]);
    expect(treffer("marktplätze app")).toEqual(["googleplay", "appstore"]);
    expect(treffer("scanner")).toEqual(["ordner"]);
    expect(treffer("gibtesnicht")).toEqual([]);
  });
});
