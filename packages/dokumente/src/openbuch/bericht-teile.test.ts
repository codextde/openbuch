import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Bericht, BerichtTabelle } from "@haben/core";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, type PDFObject, PDFRef, PDFString } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { berichtPdfData } from "../bericht.ts";
import { getCompiler } from "../test-compiler.ts";
import { lesbar } from "../test-pdf.ts";
import { compileTo, exportPdf, KEEP_PDF, PACKAGE_DIR } from "../typst-compiler.ts";
import { templateInputs } from "../vorlage-eingaben.ts";
import { type BerichtDaten, berichtInTeilen } from "./bericht-teile.ts";

const VORLAGE = join(PACKAGE_DIR, "templates", "bericht.typ");
const HEUTE = "2026-12-31";
const hasPoppler = spawnSync("pdftotext", ["-v"]).status === 0;

/** Jede 40. Zeile hat einen langen Text; mit Wiederholungen ist er länger als eine Seite und bricht um, dort darf kein Teil enden */
const konto = (nummer: number, zeilen: number, wiederholungen = 40): BerichtTabelle => ({
  titel: `${nummer} Konto (${nummer})`,
  spalten: [
    { titel: "Datum", breite: "6em" },
    { titel: "Text" },
    { titel: "Soll", rechts: true, breite: "7em" },
    { titel: "Haben", rechts: true, breite: "7em" },
  ],
  zeilen: [
    ...Array.from({ length: zeilen }, (_, i) => ({
      zellen: [
        "02.03.2026",
        i % 40 === 39 ? `Sammelbuchung ${nummer}-${i} `.repeat(wiederholungen) : `Rechnung RE-${nummer}-${i}`,
        i % 2 ? null : 11_900,
        i % 2 ? 11_900 : null,
      ],
    })),
    { art: "summe" as const, zellen: ["Summe", "", zeilen * 5_950, zeilen * 5_950] },
  ],
});

/** Kontenblätter: viele kurze und lange Tabellen, eine leere, eine ohne Überschrift */
const kontenblaetter: Bericht = {
  titel: "Kontenblätter",
  firma: "Nordlicht Software GmbH",
  kopf: [["Zeitraum", "01.01.2026 bis 31.12.2026"]],
  quer: false,
  hinweise: ["Beträge in Euro."],
  unterschriften: ["Ort, Datum"],
  tabellen: [
    ...Array.from({ length: 60 }, (_, i) => konto(1_000 + i, 3 + i)),
    { ...konto(8_400, 900), titel: undefined },
    { titel: "Ohne Bewegung", spalten: [{ titel: "Datum" }], zeilen: [], leer: "Keine Buchungen." },
    konto(9_000, 500, 600),
  ],
};

const daten = templateInputs(berichtPdfData(kontenblaetter, HEUTE), {}) as BerichtDaten;

/** Wie ohne Teile: ein Lauf, das PDF so, wie Typst es schreibt */
const amStueck = () => compileTo(getCompiler(), VORLAGE, daten, KEEP_PDF, (document) => exportPdf(getCompiler(), document, HEUTE));

interface Baum {
  tags: string[];
  /** Zellen, deren Kopfzelle es nicht gibt */
  ohneKopf: number;
  kennungen: string[];
}

/** Der Strukturbaum in Lesereihenfolge; jedes Element muss auf das über ihm zeigen */
function strukturbaum(doc: PDFDocument): Baum {
  const baum: Baum = { tags: [], ohneKopf: 0, kennungen: [] };
  const wurzel = doc.catalog.lookup(PDFName.of("StructTreeRoot"), PDFDict);
  const namen = wurzel.lookup(PDFName.of("IDTree"), PDFDict).lookup(PDFName.of("Names"), PDFArray).asArray();
  const bekannt = new Map(namen.flatMap((name, i) => (name instanceof PDFString ? [[name.asString(), namen[i + 1]] as const] : [])));
  expect([...bekannt.keys()]).toEqual([...bekannt.keys()].sort());
  const besuche = (ref: PDFObject | undefined, eltern: PDFObject | undefined): void => {
    const element = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
    // Statt eines Elements stehen dort auch Verweise auf Text, auch auf den einer zweiten Seite
    if (!(element instanceof PDFDict) || !element.has(PDFName.of("S"))) return;
    const tag = element.lookup(PDFName.of("S"), PDFName).decodeText();
    if (element.get(PDFName.of("P")) !== eltern) throw new Error(`${tag} zeigt nicht auf das Element darüber.`);
    baum.tags.push(tag);
    const kennung = element.lookupMaybe(PDFName.of("ID"), PDFString)?.asString();
    if (kennung !== undefined) {
      baum.kennungen.push(kennung);
      if (bekannt.get(kennung) !== ref) throw new Error(`${kennung} fehlt im Verzeichnis.`);
    }
    if (tag === "TD") {
      const koepfe = element.lookup(PDFName.of("A"), PDFArray).lookup(0, PDFDict).lookup(PDFName.of("Headers"), PDFArray).asArray();
      if (koepfe.some((kopf) => !(kopf instanceof PDFString) || !bekannt.has(kopf.asString()))) baum.ohneKopf++;
    }
    for (const kind of element.lookupMaybe(PDFName.of("K"), PDFArray)?.asArray() ?? []) besuche(kind, ref);
  };
  for (const kind of wurzel.lookup(PDFName.of("K"), PDFArray).asArray()) besuche(kind, doc.catalog.get(PDFName.of("StructTreeRoot")));
  return baum;
}

const anzahl = (baum: Baum, tag: string) => baum.tags.filter((t) => t === tag).length;

describe("Auswertung in Teilen", { timeout: 60_000 }, () => {
  let alt: Uint8Array;
  let neu: Uint8Array;
  beforeAll(async () => {
    alt = amStueck();
    neu = await berichtInTeilen(getCompiler(), VORLAGE, daten, HEUTE);
  }, 120_000);

  it.skipIf(!hasPoppler)("zeigt auf jeder Seite dasselbe wie am Stück gesetzt, auch die Seitenzahl und die Summen", () => {
    const seiten = (pdf: Uint8Array) => spawnSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8", maxBuffer: 1e9 }).stdout.split("\f");
    const erwartet = seiten(alt);
    expect(erwartet.length).toBeGreaterThan(60);
    expect(seiten(neu)).toEqual(erwartet);
    expect(erwartet[41]).toContain(`Seite 42 von ${erwartet.length - 1}`);
  });

  it("behält den Strukturbaum: jede Zeile und Zelle, und jede Tabelle hat ihre Kopfzeile", async () => {
    const [vorher, nachher] = await Promise.all([alt, neu].map(async (pdf) => strukturbaum(await PDFDocument.load(pdf, { updateMetadata: false }))));
    expect(await lesbar(neu)).toEqual(await lesbar(alt));
    for (const tag of ["Document", "H1", "H2", "TD", "P"]) expect([tag, anzahl(nachher!, tag)]).toEqual([tag, anzahl(vorher!, tag)]);
    expect(nachher!.ohneKopf).toBe(vorher!.ohneKopf);
    // Eine Tabelle über zwei Teile sind zwei, jede mit Kopfzeile
    const dazu = anzahl(nachher!, "Table") - anzahl(vorher!, "Table");
    expect(dazu).toBeGreaterThan(0);
    expect(anzahl(nachher!, "THead") - anzahl(vorher!, "THead")).toBe(dazu);
    expect(new Set(nachher!.kennungen).size).toBe(nachher!.kennungen.length);
  });

  it("verbindet jede Seite mit ihrem Platz im Strukturbaum", async () => {
    const doc = await PDFDocument.load(neu, { updateMetadata: false });
    const eltern = doc.catalog
      .lookup(PDFName.of("StructTreeRoot"), PDFDict)
      .lookup(PDFName.of("ParentTree"), PDFDict)
      .lookup(PDFName.of("Nums"), PDFArray)
      .asArray();
    const seiten = doc.getPages();
    expect(seiten.map(({ node }) => node.lookup(PDFName.of("StructParents"), PDFNumber).asNumber())).toEqual(seiten.map((_, i) => i));
    for (const [i, { ref }] of seiten.entries()) {
      expect(eltern[2 * i]!.toString()).toBe(String(i));
      const erstes = doc.context.lookup(doc.context.lookup(eltern[2 * i + 1], PDFArray).get(0), PDFDict);
      expect(erstes.toString()).toContain(`/Pg ${ref}`);
    }
  });

  it("ergibt aus denselben Eingaben dasselbe PDF", async () => {
    expect(Buffer.from(await berichtInTeilen(getCompiler(), VORLAGE, daten, HEUTE)).equals(neu)).toBe(true);
  });
});
