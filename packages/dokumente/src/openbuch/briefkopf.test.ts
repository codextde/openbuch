import { execFileSync, spawnSync } from "node:child_process";
import {
  type Blatt,
  type BlattInput,
  blattMitVorgaben,
  DEFAULT_OPTIONS,
  EINGEBAUTE_LAYOUTS,
  layoutPflichtangaben,
  layoutVarianten,
  type LetterheadOptions,
} from "@haben/core";
import { afterAll, describe, expect, it } from "vitest";
import { buildDunningPdf } from "../dunning.ts";
import { BEISPIEL_PNG } from "../layout-beispiele.ts";
import { pdfData, renderInvoicePdf, renderJob, templateInputs } from "../pdf.ts";
import { createRenderClient } from "../render-client.ts";
import { sampleBuyer, sampleDocument, sampleSeller } from "../samples.ts";
import type { Buyer, InvoiceDocument, Letterhead } from "../types.ts";
import { buildEInvoice } from "../xml.ts";

/* Absender, Stelle des Logos, Schriftgrößen je Teil und Ränder ohne Briefpapier auf dem gesetzten Blatt (briefkopf.typ) */

const mitBlatt = (blatt: BlattInput, mehr: Partial<LetterheadOptions> = {}): Letterhead => ({
  options: { ...DEFAULT_OPTIONS, ...mehr, blatt: blattMitVorgaben(blatt) },
});
const bild = { data: BEISPIEL_PNG, format: "png" as const };

interface Wort {
  links: number;
  oben: number;
  rechts: number;
  unten: number;
  text: string;
}

const mm = (punkt: string | undefined) => (Number(punkt) / 72) * 25.4;

/** Wörter der ersten Seite mit ihrer Lage in mm */
const woerter = (pdf: Uint8Array): Wort[] =>
  [
    ...execFileSync("pdftotext", ["-bbox", "-f", "1", "-l", "1", "-", "-"], { input: pdf, encoding: "utf8" }).matchAll(
      /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)<\/word>/g,
    ),
  ].map(([, links, oben, rechts, unten, text]) => ({ links: mm(links), oben: mm(oben), rechts: mm(rechts), unten: mm(unten), text: text! }));

const text = (pdf: Uint8Array) => execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
const finde = (seite: Wort[], gesucht: string) => {
  const wort = seite.find((einer) => einer.text === gesucht);
  if (!wort) throw new Error(`„${gesucht}“ steht nicht auf der ersten Seite`);
  return wort;
};

const LAYOUTS = EINGEBAUTE_LAYOUTS.flatMap((layout) =>
  layoutVarianten(layout).map((optionen): [string, NonNullable<Letterhead["layout"]>, boolean] => [
    `${layout.name} ${Object.values(optionen).join(" ")}`.trim(),
    { id: layout.id, optionen },
    layoutPflichtangaben(layout, optionen) === "rand",
  ]),
);

const rechnung = (letterhead: Letterhead, mehr: Partial<InvoiceDocument> = {}): InvoiceDocument => ({ ...sampleDocument(), ...mehr, ...letterhead });

const ohnePdftotext = spawnSync("pdftotext", ["-v"]).status !== 0;

describe("Absender auf dem Blatt (§ 14 Abs. 4 Nr. 1 UStG)", () => {
  const absender = (letterhead: Letterhead) => {
    const daten = templateInputs(pdfData(rechnung(letterhead)), letterhead) as { senderLine: string; footer: string[][] };
    return { zeile: daten.senderLine !== "", fuss: daten.footer.flat().includes(sampleSeller.strasse) };
  };

  it("jede Stelle lässt sich abwählen, solange die Anschrift noch an der anderen steht", () => {
    expect(absender(mitBlatt({}))).toEqual({ zeile: true, fuss: true });
    expect(absender(mitBlatt({ absenderzeile: false }))).toEqual({ zeile: false, fuss: true });
    expect(absender(mitBlatt({ firmenanschrift: false }))).toEqual({ zeile: true, fuss: false });
    expect(absender(mitBlatt({ absenderzeile: false, firmenanschrift: false }))).toEqual({ zeile: false, fuss: true });
  });

  it("nennt die eigene Fußzeile keine Anschrift, bleibt die Absenderzeile; mit Briefpapier fällt beides weg", () => {
    const eigene = (spalte: string) => mitBlatt({ absenderzeile: false }, { footerColumns: [spalte, "{iban}", "{steuernummer}"] });
    expect(absender(eigene("{firma}")).zeile).toBe(true);
    expect(absender(eigene("{firma}\n{strasse}, {plz} {ort}")).zeile).toBe(false);
    expect(absender(eigene(`www.${sampleSeller.name}.de\n{strasse}, {plz} {ort}`)).zeile).toBe(true);
    expect(absender({ ...mitBlatt({ absenderzeile: false, firmenanschrift: false }), background: bild })).toEqual({ zeile: false, fuss: false });
  });

  it.skipIf(ohnePdftotext).each(["klar", "modern", "strukturiert", "elegant", "atelier"] as const)(
    "%s: der Name steht auf der Rechnung, auch wenn die eigene Fußzeile ihn weglässt",
    async (id) => {
      const kopf = mitBlatt({ absenderzeile: false }, { footerColumns: ["{strasse}\n{plz} {ort}", "{iban}", "{steuernummer}"] });
      expect(text(await renderInvoicePdf(rechnung({ ...kopf, layout: { id, optionen: {} }, logo: bild })))).toContain(sampleSeller.name);
    },
  );

  it.skipIf(ohnePdftotext)("Name und Kontakt bleiben im Fuß, die Anschrift des Kunden an ihrer Stelle", async () => {
    const [vorher, nachher] = await Promise.all([{}, { firmenanschrift: false }].map((blatt) => renderInvoicePdf(rechnung(mitBlatt(blatt)))));
    const straße = (pdf: Uint8Array) => text(pdf).split(sampleSeller.strasse).length - 1;
    expect([straße(vorher!), straße(nachher!)]).toEqual([2, 1]);
    expect(text(nachher!)).toContain(sampleSeller.email);
    const ohneZeile = woerter(await renderInvoicePdf(rechnung(mitBlatt({ absenderzeile: false }))));
    expect(finde(ohneZeile, "Hafenweg").oben).toBeCloseTo(finde(woerter(vorher!), "Hafenweg").oben, 1);
  });
});

const client = createRenderClient({ timeoutMs: 60_000 });
afterAll(() => client.close());

/** Lage des Logos in mm, aus den verschachtelten translate() der Gruppen im SVG der ersten Seite */
async function logoLage(letterhead: Letterhead): Promise<{ links: number; oben: number; unten: number }> {
  const { svg } = await client.render(renderJob("beleg", pdfData(rechnung(letterhead)), letterhead));
  const stapel: [number, number][] = [];
  for (const [tag] of svg.matchAll(/<\/g>|<g\b[^>]*>|<image\b[^>]*>/g)) {
    if (tag === "</g>") stapel.pop();
    else if (tag.startsWith("<image")) {
      const [links, oben] = stapel.reduce(([x, y], [dx, dy]) => [x + dx, y + dy], [0, 0]);
      const hoehe = Number(/height="([\d.]+)"/.exec(tag)?.[1]);
      return { links: mm(String(links)), oben: mm(String(oben)), unten: mm(String(oben + hoehe)) };
    } else if (!tag.endsWith("/>")) {
      const [, x, y] = /translate\(([-\d.]+)[ ,]+([-\d.]+)/.exec(tag) ?? [];
      stapel.push([Number(x ?? 0), Number(y ?? 0)]);
    }
  }
  throw new Error("kein Logo im SVG");
}

describe.skipIf(ohnePdftotext)("Logo an der Anschrift", () => {
  const mitLogo = (logoAnschrift: Blatt["logoAnschrift"], layout: Letterhead["layout"]): Letterhead => ({
    ...mitBlatt({ logoAnschrift }, { logoPosition: logoAnschrift === "unter" ? "links" : "rechts" }),
    logo: bild,
    layout,
  });

  it.each(LAYOUTS)("%s: neben der Anschrift über den Angaben zum Beleg, unter ihr vor dem Betreff", async (_name, layout, randspalte) => {
    const [neben, unter] = [mitLogo("neben", layout), mitLogo("unter", layout)];
    const [lage, darunter] = [await logoLage(neben), await logoLage(unter)];
    if (randspalte) {
      // Neben einer Randspalte bleibt das Logo oben im Briefkopf
      expect(lage.unten).toBeLessThan(45);
      expect(darunter.unten).toBeLessThan(45);
      return;
    }
    expect(lage.oben).toBeGreaterThanOrEqual(44.9);
    expect(lage.links).toBeGreaterThan(105);
    // Angaben zum Beleg und Betreff beginnen darunter
    expect(finde(woerter(await renderInvoicePdf(rechnung(neben))), "2026-034").oben).toBeGreaterThan(lage.unten);
    expect(darunter.oben).toBeGreaterThanOrEqual(90);
    expect(darunter.links).toBeCloseTo(25, 0);
    const titel = woerter(await renderInvoicePdf(rechnung(unter))).filter((wort) => wort.text === "Rechnung");
    expect(Math.min(...titel.map((wort) => wort.oben))).toBeGreaterThan(darunter.unten);
  });

  it("lassen eigene Ränder neben der Anschrift keinen Platz, steht es darunter", async () => {
    const eng = { ...mitBlatt({ logoAnschrift: "neben" }, { backgroundMarginRight: 60 }), logo: bild };
    expect((await logoLage(eng)).oben).toBeGreaterThanOrEqual(90);
  });
});

const fett = (groesse: number) => ({ groesse, schnitt: "fett" as const });
const gross = (groesse: number) => ({ groesse, schnitt: "layout" as const });

describe.skipIf(ohnePdftotext)("Schriftgröße je Teil", () => {
  const hoehe = (seite: Wort[], gesucht: string) => finde(seite, gesucht).unten - finde(seite, gesucht).oben;

  it.each(LAYOUTS)("%s: jeder Teil wächst für sich, der Text bleibt", async (_name, layout) => {
    const seite = async (blatt: BlattInput) => woerter(await renderInvoicePdf(rechnung({ ...mitBlatt(blatt), layout }, { intro: "Einleitungstext" })));
    const klein = await seite({});
    const teile = { sender: gross(120), recipient: gross(120), meta: gross(120), tableHeader: gross(120), itemTitle: gross(120), footer: gross(120) };
    const alle = await seite({ schrift: teile });
    // K-1007 ist die Kundennummer, „Softwareentwicklung“ die Bezeichnung der ersten Position
    for (const wort of ["Hafenweg", "K-1007", "Softwareentwicklung", "Commerzbank"]) expect(hoehe(alle, wort) / hoehe(klein, wort)).toBeCloseTo(1.2, 1);
    const kopf = (worte: Wort[]) => finde(worte, worte.some((wort) => wort.text === "Einzelpreis") ? "Einzelpreis" : "EINZELPREIS");
    expect((kopf(alle).unten - kopf(alle).oben) / (kopf(klein).unten - kopf(klein).oben)).toBeCloseTo(1.2, 1);
    expect(hoehe(alle, "Einleitungstext")).toBeCloseTo(hoehe(klein, "Einleitungstext"), 2);
  });

  it("die IBAN im Fuß ist so groß wie die Zeile darüber, ihr Schutz vor dem Umbruch vergrößert sie nicht ein zweites Mal", async () => {
    const seite = woerter(await renderInvoicePdf(rechnung(mitBlatt({ schrift: { footer: gross(130) } }))));
    expect(hoehe(seite, "IBAN")).toBeCloseTo(hoehe(seite, "Commerzbank"), 2);
  });

  it("große, fette Angaben zum Beleg wachsen neben die Anschrift; der Zeitraum bleibt neben seiner Beschriftung", async () => {
    for (const layout of ["klar", "modern", "klassisch"]) {
      const kopf = { layout: { id: layout, optionen: {} } } as const;
      const gross = woerter(await renderInvoicePdf(rechnung({ ...mitBlatt({ schrift: { meta: { groesse: 130, schnitt: "fett" } } }), ...kopf })));
      const label = finde(gross, "Leistungszeitraum");
      const zeitraum = finde(gross, "01.–30.09.2026");
      expect(Math.abs(zeitraum.oben - label.oben), layout).toBeLessThan(0.5);
      expect(label.links, layout).toBeGreaterThanOrEqual(110);
      expect(zeitraum.rechts, layout).toBeLessThanOrEqual(190.5);
      const klein = finde(woerter(await renderInvoicePdf(rechnung({ ...mitBlatt({}), ...kopf }))), "Leistungszeitraum");
      expect(klein.links, layout).toBeGreaterThanOrEqual(125);
    }
  });

  it("Kopf und Bezeichnung wachsen mit der Tabelle und behalten ihren eigenen Schnitt", async () => {
    const daten = (schrift: BlattInput["schrift"]) => (templateInputs(pdfData(rechnung({})), mitBlatt({ schrift })) as { look: { type: object } }).look.type;
    expect(daten({ table: gross(110), tableHeader: gross(90) })).toMatchObject({ tableHeader: { size: 90 } });
    // Zusammen nie unter 80 und nie über 150 % der Größe im Layout
    expect(daten({ table: gross(80), tableHeader: gross(85) })).not.toHaveProperty("tableHeader");
    expect(daten({ table: gross(130), itemTitle: gross(130) })).toMatchObject({ itemTitle: { size: 115 } });
    // Halbfett ist breiter als normal
    const breite = async (blatt: BlattInput) => {
      const wort = finde(woerter(await renderInvoicePdf(rechnung(mitBlatt(blatt)))), "Softwareentwicklung");
      return wort.rechts - wort.links;
    };
    const normal = { groesse: 100, schnitt: "normal" as const };
    expect(await breite({ schrift: { table: normal, itemTitle: fett(100) } })).toBeGreaterThan((await breite({ schrift: { table: normal } })) + 0.5);
    expect(await breite({ schrift: { table: fett(100), itemTitle: normal } })).toBeCloseTo(await breite({ schrift: { table: normal } }), 1);
  });
});

describe.skipIf(ohnePdftotext)("Fensterumschlag nach DIN 5008, Form B", () => {
  const langerEmpfaenger: Buyer = {
    ...sampleBuyer,
    name: "Nordwerk Gesellschaft für maritime Anlagen und Hafenlogistik Verwaltungs GmbH & Co. KG",
    adresszusatz: "c/o Musterhaus",
    land: "AT",
    ansprechpartner: { name: "Mara Beispiel", abteilung: "Einkauf" },
  };
  const groesste = { sender: fett(130), recipient: fett(120), meta: fett(130) };

  it.each(LAYOUTS)("%s: auch in der größten Schrift bleibt die Anschrift im Fenster, nichts anderes ragt hinein", async (_name, layout) => {
    for (const buyer of [sampleBuyer, langerEmpfaenger]) {
      const letterhead = { ...mitBlatt({ schrift: groesste, logoAnschrift: "neben" }), logo: bild, layout };
      const seite = woerter(await renderInvoicePdf(rechnung(letterhead, { buyer })));
      const letzte = finde(seite, buyer === sampleBuyer ? "20457" : "ÖSTERREICH");
      expect(letzte.unten).toBeLessThan(91);
      expect(letzte.links).toBeGreaterThanOrEqual(20);
      const imFenster = seite.filter((wort) => wort.links < 105 && wort.oben > 45 && wort.unten < 91);
      expect(imFenster.every((wort) => wort.links >= 24.5 && wort.rechts <= 106)).toBe(true);
      expect(imFenster.map((wort) => wort.text).join(" ")).not.toMatch(/Rechnungsnummer|K-1007/);
    }
  });
});

describe.skipIf(ohnePdftotext)("Ränder ohne Briefpapier", () => {
  it("links, rechts, oben und unten wie eingestellt, auf der Mahnung ebenso", async () => {
    const gestaltung = mitBlatt({ textAb: 120, randUnten: 60 }, { backgroundMarginLeft: 40, backgroundMarginRight: 30 });
    const mahnung = await buildDunningPdf({
      ...gestaltung,
      level: 1,
      date: "2026-10-16",
      dueDate: "2026-10-26",
      seller: sampleSeller,
      buyer: sampleBuyer,
      invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16" },
      amounts: { open: 10_000, fee: 0, flatFee: 0, interest: 0, interestRate: 0, interestDays: 0, total: 10_000 },
      intro: "Bitte zahlen.",
      closing: "",
    });
    for (const [pdf, titel] of [
      [await renderInvoicePdf(rechnung(gestaltung)), "Rechnung"],
      [mahnung, "Zahlungserinnerung"],
    ] as const) {
      const seite = woerter(pdf);
      const wort = finde(seite, titel);
      expect(wort.links).toBeCloseTo(40, 0);
      expect(wort.oben).toBeGreaterThan(119);
      expect(Math.max(...seite.map((einer) => einer.rechts))).toBeLessThan(180.5);
      // Die Anschrift bleibt im Fenster
      expect(finde(seite, "Hafenweg").links).toBeCloseTo(25, 0);
    }
  });
});

describe("ZUGFeRD mit allen Einstellungen", () => {
  it("bleibt PDF/A-3b mit angehängter XML", async () => {
    const letterhead: Letterhead = {
      ...mitBlatt(
        {
          absenderzeile: false,
          logoAnschrift: "neben",
          textAb: 110,
          randUnten: 50,
          schrift: { sender: fett(130), recipient: fett(120), meta: fett(120), tableHeader: fett(120), itemTitle: fett(120), footer: fett(120) },
        },
        { backgroundMarginLeft: 30 },
      ),
      logo: bild,
    };
    const { pdf, xml } = await buildEInvoice(rechnung(letterhead));
    const roh = Buffer.from(pdf).toString("latin1");
    expect(roh).toMatch(/pdfaid:part>3<[\s\S]*pdfaid:conformance>B</);
    expect(xml).toContain("2026-034");
    // Die Einstellungen ändern nur das Blatt, nie die Daten der E-Rechnung
    expect(xml).toBe((await buildEInvoice(rechnung({}))).xml);
  });
});
