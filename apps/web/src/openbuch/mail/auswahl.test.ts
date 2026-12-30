import { describe, expect, it } from "vitest";
import type { VersandDateien } from "../../server/modules/rechnungen/index.ts";
import { anfang, dateiwahl, dazu, nachVorlagenwechsel, umgeschaltet } from "./auswahl.ts";

const angebot: VersandDateien = {
  vorlagen: [
    { id: "agb", templateId: null, filename: "AGB.pdf", size: 100 },
    { id: "wartung", templateId: "v1", filename: "Wartungsplan.pdf", size: 200 },
    { id: "webdesign", templateId: "v2", filename: "Ablauf.png", size: 300 },
  ],
  unterlagen: [],
  anPdfMoeglich: false,
  geplant: null,
};

describe("Dateien im Versandformular", () => {
  it("hakt die Anhänge der Art an, nicht die einer benannten Vorlage", () => {
    expect(dateiwahl(anfang(angebot))).toEqual([{ art: "datei", id: "agb" }]);
  });

  it("tauscht beim Wechsel der Vorlage nur deren Anhänge", () => {
    const ohneAgb = umgeschaltet(anfang(angebot), "agb", false);
    const wartung = nachVorlagenwechsel(ohneAgb, angebot, "v1");
    expect(dateiwahl(wartung)).toEqual([{ art: "datei", id: "wartung" }]);
    const mitUnterlage = dazu(wartung, { art: "unterlage", id: "vertrag", filename: "Vertrag.pdf", size: 1 });
    expect(dateiwahl(nachVorlagenwechsel(mitUnterlage, angebot, "v2")).map((d) => d.id)).toEqual(["vertrag", "webdesign"]);
    expect(dateiwahl(nachVorlagenwechsel(mitUnterlage, angebot, null)).map((d) => d.id)).toEqual(["vertrag"]);
  });

  it("zeigt bei einem geplanten Versand dessen Dateien, die übrigen ohne Haken", () => {
    const geplant = { dateien: [{ art: "unterlage" as const, id: "vertrag", filename: "Vertrag.pdf", size: 1, fest: false }], anPdf: true };
    const zeilen = anfang({ ...angebot, geplant });
    expect(dateiwahl(zeilen)).toEqual([{ art: "unterlage", id: "vertrag" }]);
    expect(zeilen.map((z) => [z.id, z.gewaehlt])).toEqual([
      ["vertrag", true],
      ["agb", false],
    ]);
  });

  it("nimmt dieselbe Datei nicht zweimal", () => {
    const zeilen = umgeschaltet(anfang(angebot), "agb", false);
    expect(dazu(zeilen, { art: "datei", id: "agb", filename: "AGB.pdf", size: 100 })).toHaveLength(1);
    expect(dateiwahl(dazu(zeilen, { art: "datei", id: "agb", filename: "AGB.pdf", size: 100 }))).toHaveLength(1);
  });
});
