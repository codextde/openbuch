import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { type Annahme, angebotMitAnnahme, annahmePdfData, buildAnnahmePdf, buildRechtstextPdf, rechtstextPdfData } from "./annahme.ts";

const annahme: Annahme = {
  sprache: "de",
  angebot: { nummer: "AN-2026-004", datum: "2026-12-01", pruefwert: "a".repeat(64) },
  verkaeufer: "Muster GmbH",
  kunde: "Erika Beispiel",
  name: 'Erika #eval("1") Beispiel',
  ort: "Köln",
  zeitpunkt: "29. Dezember 2026 um 10:15:03 Uhr",
  tag: "2026-12-29",
  weg: "vor_ort",
  ip: "",
  positionen: [{ nummer: "1", text: "Beratung", betrag: "100,00 €" }],
  summen: [{ label: "Gesamtbetrag", betrag: "119,00 €" }],
  rechtstexte: [{ label: "Widerrufsbelehrung", fassung: "Fassung 2" }],
  sofortBeginnen: false,
  privat: true,
  unterschrift: {
    breite: 600,
    hoehe: 200,
    striche: [
      [
        [0, 0],
        [600, 200],
        [900, -5],
      ],
      [[300, 100]],
    ],
  },
};

describe("Seite über die Annahme eines Angebots", () => {
  it("nennt Erklärung, Zahlungspflicht nur bei Privatkunden und die Unterschrift als Anteile im Feld", () => {
    const data = annahmePdfData(annahme);
    expect(data.statement).toBe("Ich nehme das Angebot AN-2026-004 vom 01.12.2026 verbindlich an. Ich bestelle damit zahlungspflichtig.");
    expect(annahmePdfData({ ...annahme, privat: false }).statement).not.toContain("zahlungspflichtig");
    expect(data.signature).toMatchObject({
      ratio: 0.333,
      strokes: [
        [
          [0, 0],
          [1, 1],
          [1, 0],
        ],
        [[0.5, 0.5]],
      ],
    });
    expect(data.rows.map((r) => r.label)).not.toContain("IP-Adresse");
    expect(data.earlyStart).toBeNull();
  });

  it("hängt sich an das Angebot, dessen Seiten bleiben", async () => {
    const angebot = await buildRechtstextPdf({ titel: "Angebot", firma: "Muster GmbH", fassung: "Fassung 1", tag: "2026-12-01", text: "Text\n\n".repeat(80) });
    const seiten = (await PDFDocument.load(angebot)).getPageCount();
    const beides = await PDFDocument.load(await angebotMitAnnahme(angebot, { ...annahme, sprache: "en" }));
    expect(beides.getPageCount()).toBe(seiten + (await PDFDocument.load(await buildAnnahmePdf(annahme))).getPageCount());
  });

  it("erkennt kurze Absätze ohne Satzzeichen als Zwischenüberschrift", () => {
    const { paragraphs } = rechtstextPdfData({
      titel: "AGB",
      firma: "Muster GmbH",
      fassung: "Fassung 1",
      tag: "2026-12-01",
      text: "§ 1 Geltung\n\nEs gilt dies.\nUnd das.\n\n\n",
    });
    expect(paragraphs).toEqual([
      { heading: true, lines: ["§ 1 Geltung"] },
      { heading: false, lines: ["Es gilt dies.", "Und das."] },
    ]);
  });
});
