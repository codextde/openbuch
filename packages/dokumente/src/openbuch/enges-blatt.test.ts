import { execFileSync, spawnSync } from "node:child_process";
import { type BlattInput, blattMitVorgaben, DEFAULT_OPTIONS, EINGEBAUTE_LAYOUTS, layoutVarianten, type LetterheadOptions } from "@haben/core";
import { describe, expect, it } from "vitest";
import { renderInvoicePdf } from "../pdf.ts";
import { sampleDocument } from "../samples.ts";
import type { InvoiceDocumentLine, Letterhead } from "../types.ts";

/* Erlaubte, aber extreme Einstellungen: Nichts liegt übereinander, und nichts steht so nah am Blattrand, dass ein Drucker es abschneidet */

interface Wort {
  links: number;
  oben: number;
  rechts: number;
  unten: number;
  text: string;
}
const mm = (punkt: string | undefined) => (Number(punkt) / 72) * 25.4;
const woerter = (pdf: Uint8Array, seite: number): Wort[] =>
  [
    ...execFileSync("pdftotext", ["-bbox", "-f", String(seite), "-l", String(seite), "-", "-"], { input: pdf, encoding: "utf8" }).matchAll(
      /<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]+)<\/word>/g,
    ),
  ].map(([, links, oben, rechts, unten, text]) => ({ links: mm(links), oben: mm(oben), rechts: mm(rechts), unten: mm(unten), text: text! }));

/** Wortpaare, die sich überdecken; die Kästen von pdftotext sind höher als die Schrift, darum mit 0,9 mm Spiel */
const uebereinander = (seite: Wort[]) =>
  seite.flatMap((a, i) =>
    seite
      .slice(i + 1)
      .filter((b) => a.links + 0.2 < b.rechts && b.links + 0.2 < a.rechts && a.oben + 0.9 < b.unten && b.oben + 0.9 < a.unten)
      .map((b) => `${a.text}|${b.text}`),
  );

const LAYOUTS = EINGEBAUTE_LAYOUTS.flatMap((layout) =>
  layoutVarianten(layout).map((optionen): [string, NonNullable<Letterhead["layout"]>] => [
    `${layout.name} ${Object.values(optionen).join(" ")}`.trim(),
    { id: layout.id, optionen },
  ]),
);
const position = (description: string, quantity: number, unitPrice: number): InvoiceDocumentLine =>
  ({ description, quantity, unit: "Std.", unitPrice, taxRate: 1900 }) as InvoiceDocumentLine;
const pdf = (layout: Letterhead["layout"], blatt: BlattInput, lines: InvoiceDocumentLine[], mehr: Partial<LetterheadOptions> = {}) =>
  renderInvoicePdf({ ...sampleDocument({ lines }), layout, options: { ...DEFAULT_OPTIONS, ...mehr, blatt: blattMitVorgaben(blatt) } });

describe.skipIf(spawnSync("pdftotext", ["-v"]).status !== 0)("extreme Einstellungen des Blatts", () => {
  const gross = (tableHeader: number, itemTitle = 100): BlattInput => ({
    schrift: Object.fromEntries(Object.entries({ table: 130, tableHeader, itemTitle }).map(([teil, groesse]) => [teil, { groesse, schnitt: "layout" }])),
  });
  /** Nur die Tabelle: Die Schmuckschrift von Elegant hat Kästen, die in jedem Blatt über die Anschrift ragen */
  const tabelle = (datei: Uint8Array) => {
    const seite = woerter(datei, 1);
    const kopf = seite.find(({ text }) => /^(Netto|Betrag|Einzelpreis)$/i.test(text) || text === "%")!;
    return seite.filter(({ oben }) => oben > kopf.oben - 3 && oben < kopf.oben + 45);
  };

  it.each(LAYOUTS)("%s: große Tabelle neben breiten Rändern, Menge und Beträge bleiben nebeneinander", async (_name, layout) => {
    const zeilen = [position("Montage", 12_345, 1_234_56), position("Beratung", 2_500, 95_00)];
    const worte = tabelle(await pdf(layout, gross(130, 130), zeilen, { backgroundMarginLeft: 40, backgroundMarginRight: 45 }));
    expect(worte.map(({ text }) => text)).toEqual(expect.arrayContaining(["12,345", "1.234,56", "15.240,64"]));
    expect(uebereinander(worte)).toEqual([]);
  });

  it.each(LAYOUTS)("%s: Tabelle auf 130 und Tabellenkopf auf 115 Prozent bei üblichen Beträgen", async (_name, layout) => {
    expect(uebereinander(tabelle(await pdf(layout, gross(115), [position("Beratung", 12_500, 1_250_00)])))).toEqual([]);
  });

  it("passt die Tabelle, bleibt sie so groß wie gewählt", async () => {
    const hoehe = async (blatt: BlattInput) => {
      const { oben, unten } = woerter(await pdf({ id: "klar", optionen: {} }, blatt, [position("Beratung", 2_500, 95_00)]), 1).find(
        ({ text }) => text === "95,00",
      )!;
      return unten - oben;
    };
    expect((await hoehe(gross(100))) / (await hoehe({}))).toBeCloseTo(1.3, 2);
  });

  const viele = Array.from({ length: 45 }, (_, i) => position(`Beratung ${i + 1}`, 2_500, 95_00));
  it.each([10, 12, 13, 20].flatMap((rand) => EINGEBAUTE_LAYOUTS.map(({ id, name }) => [rand, name, id] as const)))(
    "%s mm oberer Rand, %s: Die Zeile über den Folgeseiten bleibt ganz auf dem Blatt und neben dem Übertrag",
    async (rand, _name, id) => {
      const datei = await pdf({ id, optionen: {} }, { randObenFolge: rand, folgekopf: true }, viele);
      const seite = woerter(datei, 2);
      const nummer = seite.find(({ text }) => text === "2026-034")!;
      // Der Kasten beginnt bis 1 mm über den Buchstaben, sie selbst stehen 5 mm unter der Kante
      expect(nummer.oben).toBeGreaterThan(4);
      const kopfbereich = seite.filter(({ oben }) => oben < nummer.oben + 6);
      expect(kopfbereich.map(({ text }) => text)).toEqual(expect.arrayContaining(["Rechnung", "Übertrag"]));
      expect(uebereinander(kopfbereich)).toEqual([]);
    },
  );
});
