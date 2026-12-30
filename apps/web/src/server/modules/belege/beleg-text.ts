import { erkannterText } from "../textebene/index.ts";
import { loadDocumentFile } from "./belegdatei.ts";
import { pdfTextLines } from "./pdf-text.ts";

/** Text der ersten Seiten eines PDF-Belegs, bei Scans und Fotos der erkannte; leer, wenn es beides nicht gibt */
export async function belegText(id: string): Promise<string> {
  const datei = await loadDocumentFile(id);
  if (!datei) return "";
  const pdf = Buffer.from(datei.bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
  const zeilen = pdf ? await pdfTextLines(datei.bytes) : null;
  return zeilen?.map((zeile) => zeile.text).join("\n") || erkannterText(id);
}
