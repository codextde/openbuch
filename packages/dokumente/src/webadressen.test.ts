import { EINGEBAUTE_LAYOUTS } from "@haben/core";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderInvoicePdf } from "./pdf.ts";
import { sampleDocument } from "./samples.ts";

/** Webadressen in Einleitung, Positionstext und Hinweis sind im PDF klickbar, alles andere bleibt Text */

async function ziele(pdf: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().flatMap((page) => {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    return (annots?.asArray() ?? []).flatMap((ref) => {
      const uri = doc.context.lookup(ref, PDFDict).lookupMaybe(PDFName.of("A"), PDFDict)?.lookupMaybe(PDFName.of("URI"), PDFString);
      return uri ? [uri.asString()] : [];
    });
  });
}

function dokument(texte: { intro?: string; note?: string; detail?: string }) {
  const doc = sampleDocument({ intro: texte.intro ?? "", note: texte.note ?? "" });
  return { ...doc, lines: doc.lines.map((line, i) => (i === 0 ? { ...line, detail: texte.detail ?? "" } : line)) };
}

describe("Webadressen im PDF", () => {
  it.each([undefined, ...EINGEBAUTE_LAYOUTS.map(({ id }) => id)])("sind in Einleitung, Position und Hinweis Links (%s)", async (id) => {
    const doc = dokument({
      intro: "Unterlagen: https://example.org/plan?raum=2&stock=1.",
      detail: "- Datenblatt (http://example.org/daten_(neu)), *https://example.org/fett*",
      note: "Fragen an mailto:hallo@example.org!",
    });
    const pdf = await renderInvoicePdf(id ? { ...doc, layout: { id } } : doc);
    expect([...new Set(await ziele(pdf))].sort()).toEqual([
      "http://example.org/daten_(neu)",
      "https://example.org/fett",
      "https://example.org/plan?raum=2&stock=1",
      "mailto:hallo@example.org",
    ]);
  });

  it("verlinkt keine anderen Schemas", async () => {
    const pdf = await renderInvoicePdf(dokument({ note: "javascript:alert(1) file:///etc/passwd ftp://example.org hallo@example.org" }));
    expect(await ziele(pdf)).toEqual([]);
  });
});
