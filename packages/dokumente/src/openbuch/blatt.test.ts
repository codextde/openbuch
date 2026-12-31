import { execFileSync, spawnSync } from "node:child_process";
import { type Blatt, blattMitVorgaben, DEFAULT_BLATT, DEFAULT_OPTIONS, EINGEBAUTE_LAYOUTS, layoutVarianten, type LetterheadOptions } from "@haben/core";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { BEISPIEL_PNG } from "../layout-beispiele.ts";
import { buildDeliveryNotePdf } from "../order.ts";
import { pdfData, renderInvoicePdf } from "../pdf.ts";
import { buildQuotePdf, quotePdfData } from "../quote.ts";
import { sampleDocument } from "../samples.ts";
import type { InvoiceDocument, Letterhead } from "../types.ts";

/** Folgeseiten, Übertrag, Spalten, Schriftgrößen und Ränder auf dem gesetzten Blatt */

const mitBlatt = (blatt: Partial<Blatt>, mehr: Partial<LetterheadOptions> = {}): Letterhead => ({
  options: { ...DEFAULT_OPTIONS, ...mehr, blatt: blattMitVorgaben(blatt) },
});

const briefpapier: Letterhead = { background: { data: BEISPIEL_PNG, format: "png" } };

/** 45 Positionen, jede dritte mit mehrzeiligem Text, jede fünfte mit Rabatt */
function lang(mehr: Partial<InvoiceDocument> = {}): InvoiceDocument {
  const doc = sampleDocument({
    lines: Array.from({ length: 45 }, (_, i) => ({
      description: `Leistung${i + 1}`,
      quantity: 1000,
      unit: "Std.",
      unitPrice: 1000 + i,
      taxRate: 1900 as const,
      ...(i % 5 === 0 ? { discount: { kind: "prozent" as const, value: 1000 } } : {}),
    })),
  });
  const lines = doc.lines.map((line, i) => ({
    ...line,
    ...(i % 3 === 0 ? { detail: `Anfang${i + 1}\nmitte\nmitte\nEnde${i + 1}` } : {}),
    ...(i % 2 === 0 ? { itemNumber: `L-${i + 1}`, gtin: "4006381333931" } : {}),
  }));
  return { ...doc, lines, ...mehr };
}

/** Text je Seite, wie er auf dem Blatt steht */
const seiten = (pdf: Uint8Array): string[] =>
  execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" })
    .split("\f")
    .filter((seite) => seite.trim());

/** Wörter einer Seite mit ihrer Lage in mm */
const woerter = (pdf: Uint8Array, seite: number) =>
  [
    ...execFileSync("pdftotext", ["-bbox", "-f", String(seite), "-l", String(seite), "-", "-"], { input: pdf, encoding: "utf8" }).matchAll(
      /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)<\/word>/g,
    ),
  ].map(([, links, oben, rechts, unten, text]) => {
    const mm = (punkt: string | undefined) => (Number(punkt) / 72) * 25.4;
    return { links: mm(links), oben: mm(oben), rechts: mm(rechts), unten: mm(unten), text: text! };
  });

const cent = (text: string) => Number(text.replace(/[.,]/g, ""));
const uebertrag = (seite: string) => [...seite.matchAll(/Übertrag\s+([\d.]+,\d\d)/g)].map((treffer) => cent(treffer[1]!));
/** Positionen einer Seite nach ihrer Bezeichnung */
const positionen = (seite: string) => [...seite.matchAll(/Leistung(\d+)/g)].map((treffer) => Number(treffer[1]));

/** Alle Layouts mit ihren Vorlagen, je Vorlage eine Variante */
const LAYOUTS = EINGEBAUTE_LAYOUTS.flatMap((layout) =>
  layoutVarianten(layout).map((optionen): [string, NonNullable<Letterhead["layout"]>] => [
    `${layout.name} ${Object.values(optionen).join(" ")}`.trim(),
    { id: layout.id, optionen },
  ]),
);

describe.skipIf(spawnSync("pdftotext", ["-v"]).status !== 0)("Folgeseiten", () => {
  it.each(LAYOUTS)("%s: Übertrag unten und oben gleich der Summe der Positionen davor, Kopf auf jeder Folgeseite", async (_name, layout) => {
    const doc = lang({ layout });
    const blaetter = seiten(await renderInvoicePdf(doc));
    expect(blaetter.length).toBeGreaterThan(1);
    const bis = { nummer: 0, summe: 0 };
    for (const [i, blatt] of blaetter.entries()) {
      expect(blatt.includes("Rechnung 2026-034 · Beispiel GmbH")).toBe(i > 0);
      const oben = bis.nummer > 0 && bis.nummer < 45 ? [bis.summe] : [];
      for (const nummer of positionen(blatt)) {
        expect(nummer).toBe(bis.nummer + 1);
        bis.nummer = nummer;
        bis.summe += doc.lines[nummer - 1]!.net;
      }
      const unten = bis.nummer < 45 ? [bis.summe] : [];
      expect(uebertrag(blatt)).toEqual([...oben, ...unten]);
    }
    expect(bis).toEqual({ nummer: 45, summe: doc.totals.net });
  });

  it("der Übertrag stimmt auch ohne Einzelpreis, mit ausgeblendeten Preisen und bei Bruttopreisen", async () => {
    const erster = async (doc: InvoiceDocument) => uebertrag(seiten(await renderInvoicePdf(doc))[0]!)[0];
    const ohneSpalte = lang(mitBlatt({ einzelpreis: false }));
    const nummern = positionen(seiten(await renderInvoicePdf(ohneSpalte))[0]!);
    const summe = (doc: InvoiceDocument, anzahl: number) => doc.lines.slice(0, anzahl).reduce((s, line) => s + line.net, 0);
    expect(await erster(ohneSpalte)).toBe(summe(ohneSpalte, nummern.length));
    const versteckt = lang();
    versteckt.lines = versteckt.lines.map((line) => ({ ...line, hidePrice: true }));
    expect(await erster(versteckt)).toBe(summe(versteckt, positionen(seiten(await renderInvoicePdf(versteckt))[0]!).length));
    const brutto = pdfData(sampleDocument({ priceMode: "brutto" }));
    expect(brutto.lines.at(-1)!.carry).toBe(brutto.totals.gross.value);
  });

  it("im Angebot zählen optionale Positionen nicht in den Übertrag, auf dem Lieferschein steht keiner", async () => {
    const doc = lang();
    const lines = doc.lines.map((line, i) => (i === 2 ? { ...line, kind: "optional" as const } : line));
    const angebot = quotePdfData({ ...doc, lines, validUntil: "2026-12-31" });
    expect(angebot.lines[2]!.carry).toBe(angebot.lines[1]!.carry);
    expect(uebertrag(seiten(await buildQuotePdf({ ...doc, lines, validUntil: "2026-12-31" }))[0]!)).toHaveLength(1);
    const schein = seiten(
      await buildDeliveryNotePdf({
        ...doc,
        date: doc.issueDate,
        deliveryDate: doc.issueDate,
        reference: { kind: "rechnung", number: "1", issueDate: doc.issueDate },
      }),
    );
    expect(schein.length).toBeGreaterThan(1);
    expect(schein.join("")).not.toContain("Übertrag");
    expect(schein[1]).toContain("Lieferschein 2026-034 · Beispiel GmbH");
  });

  it("lässt sich einzeln abwählen, eine Seite allein bleibt ohne", async () => {
    const aus = seiten(await renderInvoicePdf(lang(mitBlatt({ folgekopf: false, uebertrag: false, seitenzahl: "aus" })))).join("");
    expect(aus).not.toMatch(/Übertrag|· Beispiel GmbH|Seite 1/);
    const eine = seiten(await renderInvoicePdf(sampleDocument()));
    expect(eine).toHaveLength(1);
    expect(eine[0]).not.toMatch(/Übertrag|· Beispiel GmbH|Seite 1/);
  });

  it("die Seitenzahl steht rechts oder in der Mitte", async () => {
    const von = async (blatt: Partial<Blatt>) => {
      const zeile = woerter(await renderInvoicePdf(lang(mitBlatt(blatt))), 1).filter((wort) => wort.oben > 260 && ["Seite", "1", "von"].includes(wort.text));
      return zeile.find((wort) => wort.text === "Seite")!.links;
    };
    expect(await von({})).toBeGreaterThan(170);
    expect(await von({ seitenzahl: "mitte" })).toBeGreaterThan(95);
    expect(await von({ seitenzahl: "mitte" })).toBeLessThan(110);
  });

  it.each(LAYOUTS)("%s: eine Position bleibt auf einer Seite, eine sehr lange bricht um und verliert nichts", async (_name, layout) => {
    const doc = lang({ layout });
    for (const blatt of seiten(await renderInvoicePdf(doc))) {
      for (const [, nummer] of blatt.matchAll(/Anfang(\d+)/g)) expect(blatt).toContain(`Ende${nummer}`);
    }
    doc.lines = doc.lines.slice(0, 2);
    doc.lines[1]!.detail = Array.from({ length: 90 }, (_, i) => `Absatz${i}x`).join("\n");
    const alles = seiten(await renderInvoicePdf(doc)).join("");
    for (const i of [0, 45, 89]) expect(alles).toContain(`Absatz${i}x`);
  });
});

describe.skipIf(spawnSync("pdftotext", ["-v"]).status !== 0)("Spalten, Schriftgröße und Ränder", () => {
  /** Alle zusätzlichen Spalten in der größten Schrift, daneben Beschreibungen mit `saetze` nummerierten Sätzen */
  function eng(saetze: readonly number[], layout: NonNullable<Letterhead["layout"]>, mehr: Letterhead = {}): InvoiceDocument {
    const groesse = { groesse: 130, schnitt: "layout" as const };
    const gestaltung = mitBlatt({ gtin: true, rabattSpalte: true, zusammenhalten: true, schrift: { ...DEFAULT_BLATT.schrift, table: groesse } });
    const doc = lang({ ...gestaltung, ...mehr, layout });
    const text = (zeile: number, anzahl: number) =>
      Array.from({ length: anzahl }, (_, i) => `Z${zeile}S${i + 1}x Lieferung und Montage der Regale im Lager nach Absprache.`).join(" ");
    const lines = saetze.map((anzahl, i) => ({
      ...doc.lines[i * 5]!,
      unitPrice: 123_456_78,
      net: 111_111_10,
      itemNumber: "ART-2026-0815-XL",
      gtin: "4006381333931",
      detail: text(i, anzahl),
    }));
    return { ...doc, lines };
  }

  it.each(LAYOUTS)("%s: Neben Artikelnummer, GTIN und Rabatt bleibt die Beschreibung lesbar breit, und kein Satz fehlt", async (_name, layout) => {
    const saetze = [24, 29, 1, 60];
    for (const mehr of [{}, { ...briefpapier }]) {
      const pdf = await renderInvoicePdf(eng(saetze, layout, mehr));
      const blaetter = seiten(pdf).map((_, i) => woerter(pdf, i + 1));
      const zaehler = blaetter.flat().filter((wort) => /^Z\dS\d+x$/.test(wort.text));
      // Typst setzt eine zu hohe Zeile über das Blatt hinaus, und pdftotext zeigt sie dann nicht mehr
      expect(zaehler.map((wort) => wort.text)).toEqual(saetze.flatMap((anzahl, zeile) => Array.from({ length: anzahl }, (_, i) => `Z${zeile}S${i + 1}x`)));
      expect(Math.max(...zaehler.map((wort) => wort.unten))).toBeLessThan(297 - 20);
      const zelle = blaetter.flat().filter((wort) => /^(Lieferung|Montage|Regale|Absprache\.)$/.test(wort.text));
      expect(Math.max(...zelle.map((wort) => wort.rechts)) - Math.min(...zelle.map((wort) => wort.links))).toBeGreaterThan(36);
    }
  });

  it("was neben der Beschreibung keinen Platz hat, steht an ihr: die Nummern darüber, der Rabatt als Satz darunter", async () => {
    const [erste] = seiten(await renderInvoicePdf(eng([1], LAYOUTS[0]![1])));
    expect(erste).toMatch(/ART-2026-0815-XL\n\s+GTIN 4006381333931/);
    expect(erste).toMatch(/Pos\.\s+Beschreibung\s+Menge/);
    // In üblicher Schrift passt die Artikelnummer, nur die GTIN nicht mehr
    expect(seiten(await renderInvoicePdf(lang(mitBlatt({ gtin: true, rabattSpalte: true }))))[0]).toMatch(
      /Pos\.\s+Art\.-Nr\.\s+Beschreibung.*\n[\s\S]*GTIN 4006381333931/,
    );
  });

  it("Spalten in eigener Reihenfolge mit eigenen Namen, GTIN und Rabatt in eigener Spalte", async () => {
    const blatt: Partial<Blatt> = {
      spaltenFolge: ["description", "quantity", "itemNumber", "unitPrice", "discount", "vat", "gtin"],
      spaltenNamen: { quantity: "Aufwand", net: "Betrag" },
      gtin: true,
      rabattSpalte: true,
    };
    const erste = async (mehr: Partial<Blatt>) => seiten(await renderInvoicePdf(lang(mitBlatt({ ...blatt, ...mehr }))))[0]!;
    const ohneGtin = await erste({ gtin: false });
    expect(ohneGtin).toMatch(/Pos\.\s+Beschreibung\s+Aufwand\s+Art\.-Nr\.\s+Einzelpreis\s+Rabatt\s+USt\s+Betrag/);
    expect(ohneGtin).toMatch(/\b1\s+Leistung1\s+1 Std\.\s+L-1\s+10,00 €\s+10 %\s+19 %\s+9,00 €/);
    expect(ohneGtin).not.toContain("abzüglich");
    const ohnePreis = await erste({ einzelpreis: false });
    expect(ohnePreis).toMatch(/Pos\.\s+Beschreibung\s+Aufwand\s+Art\.-Nr\.\s+Rabatt\s+USt\s+GTIN\s+Betrag/);
    expect(ohnePreis).toMatch(/\b1\s+Leistung1\s+1 Std\.\s+L-1\s+10 %\s+19 %\s+4006381333931\s+9,00 €/);
  });

  it("ohne GTIN und Rabatt an den Positionen fehlen die Spalten, bei Bruttopreisen und auf Englisch gelten die üblichen Namen", () => {
    const gestaltung = mitBlatt({ gtin: true, rabattSpalte: true, spaltenNamen: { net: "Betrag", quantity: "Aufwand" } });
    const spalten = (mehr: Partial<InvoiceDocument>) => pdfData({ ...sampleDocument(mehr), ...mehr, ...gestaltung }).tableColumns.map(({ label }) => label);
    expect(spalten({})).toEqual(["Pos.", "Beschreibung", "Aufwand", "Einzelpreis", "USt", "Betrag"]);
    expect(spalten({ priceMode: "brutto" }).at(-1)).toBe("Brutto");
    expect(spalten({ language: "en" })).toEqual(["No.", "Description", "Qty", "Unit price", "VAT", "Net"]);
  });

  it("ein ausgeblendeter Einzelpreis bleibt auch für eigene Layouts leer", () => {
    const daten = pdfData(lang(mitBlatt({ einzelpreis: false })));
    expect(daten.lines.every((line) => line.unitPrice === "")).toBe(true);
    expect(daten.tableColumns.map(({ key }) => key)).not.toContain("unitPrice");
  });

  it("mit und ohne Briefpapier gelten eigene Ränder oben und unten, auf der ersten Seite andere als danach", async () => {
    const doc = lang({ ...briefpapier, ...mitBlatt({ textAb: 120, randUnten: 80, randObenFolge: 50, randUntenFolge: 25 }, { footerHidden: true }) });
    const pdf = await renderInvoicePdf(doc);
    const [erste, zweite] = [woerter(pdf, 1), woerter(pdf, 2)];
    const inhalt = (seite: typeof erste) => seite.filter((wort) => /^(Leistung|Ende)\d+$/.test(wort.text));
    expect(erste.find((wort) => wort.text === "Rechnung")!.oben).toBeGreaterThan(119);
    expect(Math.max(...inhalt(erste).map((wort) => wort.unten))).toBeLessThan(297 - 80);
    // Alles auf der ersten Seite bleibt über dem unteren Streifen, auch Übertrag und Seitenzahl nah am Text
    expect(Math.max(...erste.map((wort) => wort.unten))).toBeLessThan(297 - 65);
    expect(Math.min(...inhalt(zweite).map((wort) => wort.oben))).toBeGreaterThan(50);
    expect(Math.max(...inhalt(zweite).map((wort) => wort.unten))).toBeGreaterThan(297 - 60);
    expect(Math.max(...inhalt(zweite).map((wort) => wort.unten))).toBeLessThan(297 - 25);
    // Dieselben Ränder gelten ohne Briefpapier
    const { background: _ohne, ...ohne } = doc;
    expect(woerter(await renderInvoicePdf(ohne), 1).find((wort) => wort.text === "Rechnung")!.oben).toBeGreaterThan(119);
  });

  it.each(LAYOUTS)("%s: Die Vorschau legt eine eigene Folgeseite des Briefpapiers unter jedes weitere Blatt", async (_name, layout) => {
    const seitenMitBild = async (mehr: Letterhead) => {
      const pdf = await PDFDocument.load(await renderInvoicePdf(lang({ ...briefpapier, ...mehr, layout })));
      return pdf.getPages().map((seite) => (seite.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.entries().length ?? 0) > 0);
    };
    const [erste, ...folge] = await seitenMitBild({ backgroundNext: briefpapier.background! });
    expect([erste, ...new Set(folge)]).toEqual([true, true]);
    expect(new Set((await seitenMitBild({})).slice(1))).toEqual(new Set([false]));
  });

  it("die Fußzeile bleibt auf dem Blatt, auch wenn der eigene Rand für sie zu klein ist", async () => {
    const pdf = await renderInvoicePdf(lang({ ...briefpapier, ...mitBlatt({ randUnten: 15 }) }));
    const unten = woerter(pdf, 1);
    expect(unten.find((wort) => wort.text === "IBAN")).toBeDefined();
    expect(Math.max(...unten.map((wort) => wort.unten))).toBeLessThan(295);
  });

  it("die Anschrift lässt sich verschieben, Betreff und Tabelle bleiben stehen", async () => {
    const lage = async (blatt: Partial<Blatt>, text: string) => woerter(await renderInvoicePdf(lang(mitBlatt(blatt))), 1).find((wort) => wort.text === text)!;
    const [vorher, nachher] = [await lage({}, "Beispiel"), await lage({ anschriftLinks: 30, anschriftOben: 42 }, "Beispiel")];
    expect(nachher.links - vorher.links).toBeCloseTo(5, 1);
    expect(nachher.oben - vorher.oben).toBeCloseTo(-3, 1);
    expect((await lage({ anschriftLinks: 30, anschriftOben: 42 }, "Rechnung")).oben).toBeCloseTo((await lage({}, "Rechnung")).oben, 1);
  });

  it.each(LAYOUTS)("%s: größere Schrift je Bereich, das Anschriftfeld bleibt gleich", async (_name, layout) => {
    const groesse = (schnitt: "layout" | "fett") => ({ groesse: 130, schnitt });
    const schrift = { ...DEFAULT_BLATT.schrift, text: groesse("layout"), heading: groesse("fett"), table: groesse("layout"), totals: groesse("fett") };
    const blatt: Partial<Blatt> = { schrift };
    const [klein, gross] = await Promise.all(
      [{}, blatt].map(async (wahl) => woerter(await renderInvoicePdf({ ...sampleDocument({ intro: "Einleitungstext" }), layout, ...mitBlatt(wahl) }), 1)),
    );
    const hoehe = (seite: typeof klein, text: string) => {
      const wort = seite!.find((einer) => einer.text === text)!;
      return wort.unten - wort.oben;
    };
    for (const text of ["Einleitungstext", "Rechnung"]) expect(hoehe(gross, text) / hoehe(klein, text)).toBeGreaterThan(1.2);
    expect(hoehe(gross, "Hafenweg")).toBeCloseTo(hoehe(klein, "Hafenweg"), 2);
  });
});
