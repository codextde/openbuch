import { loadDocumentFile } from "./belegdatei.ts";
import { pdfTextLines } from "./pdf-text.ts";

/** Text der ersten Seiten eines PDF-Belegs; leer ohne Textebene, bei Fotos und wenn sich die Datei nicht lesen lässt */
export async function belegText(id: string): Promise<string> {
  const datei = await loadDocumentFile(id);
  if (!datei || Buffer.from(datei.bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return "";
  return ((await pdfTextLines(datei.bytes)) ?? []).map((zeile) => zeile.text).join("\n");
}
