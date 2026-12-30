import { ANHANGTYPEN, ANHANGTYPEN_TEXT, type AnhangMime, type Anhangtyp, ohneAnhangEndung } from "@haben/core";
import { unzipSync } from "fflate";
import { lockFileUse } from "../../../db/file-in-use.ts";
import type { Tx } from "../../../db/index.ts";
import { MAX_DOCUMENT_SIZE } from "../../../grenzen.ts";
import { type AttachmentFile, attachmentFilename } from "../../../pdf-anhang.ts";
import { sha256Of, sniff, storeFile } from "../../../storage.ts";

/* Anhänge an Rechnung, Angebot und Vorlage: neben PDF auch Bilder und Tabellen (ANHANGTYPEN), am Inhalt erkannt */

const istPrefix = (bytes: Buffer, text: string, ab = 0) => bytes.subarray(ab, ab + text.length).toString("latin1") === text;

/**
 * Tabellen sind ZIP-Dateien; ihre Namen stehen darin unkomprimiert. ODS beginnt nach seiner Norm mit dem Eintrag „mimetype“
 * (OpenDocument 1.3, Teil 2, 3.3).
 */
function tabelle(bytes: Buffer): "xlsx" | "ods" | null {
  if (!istPrefix(bytes, "PK\x03\x04")) return null;
  if (istPrefix(bytes, `mimetype${ANHANGTYPEN.ods.mimeType}PK`, 30)) return "ods";
  return bytes.includes("[Content_Types].xml") && bytes.includes("xl/workbook.xml") ? "xlsx" : null;
}

/** Makros liegen in Excel in vbaProject.bin, in OpenDocument in den Ordnern Basic und Scripts. Eine ZIP-Datei, die sich nicht lesen lässt, zählt als eine mit */
function mitMakros(bytes: Buffer): boolean {
  const namen: string[] = [];
  try {
    unzipSync(bytes, {
      filter: ({ name }) => {
        namen.push(name);
        return false;
      },
    });
  } catch {
    return true;
  }
  return namen.some((name) => /(^|\/)(basic|scripts)\/|vbaproject/i.test(name));
}

function typVon(file: AttachmentFile): Anhangtyp | null {
  const erkannt = sniff(file.bytes);
  if (erkannt) return erkannt.kind === "pdf" || erkannt.kind === "png" || erkannt.kind === "jpeg" ? erkannt.kind : null;
  const bytes = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  // CSV hat kein Kennzeichen: Die Endung zählt, und der Inhalt muss Text sein
  return tabelle(bytes) ?? (ANHANGTYPEN.csv.muster.test(file.filename) && !bytes.includes(0) ? "csv" : null);
}

const MAKROS = "Die Tabelle enthält Makros oder ist beschädigt. Speichere sie ohne Makros oder als PDF.";

/** Was gegen die Datei als Anhang spricht, oder null */
export function anhangProblem(file: AttachmentFile): string | null {
  if (file.bytes.byteLength === 0) return `${file.filename}: Die Datei ist leer.`;
  if (file.bytes.byteLength > MAX_DOCUMENT_SIZE) return `${file.filename}: größer als 20 MB.`;
  const typ = typVon(file);
  if (!typ) return `${file.filename}: Als Anhang gehen nur ${ANHANGTYPEN_TEXT}.`;
  return (typ === "xlsx" || typ === "ods") && mitMakros(Buffer.from(file.bytes)) ? `${file.filename}: ${MAKROS}` : null;
}

/** Dateiname mit der Endung, die zum Inhalt passt: Ein PNG namens „foto.pdf“ heißt danach „foto.png“ */
function anhangName(raw: string, typ: Anhangtyp): string {
  const { endung, muster } = ANHANGTYPEN[typ];
  // attachmentFilename nimmt Pfad und Steuerzeichen heraus und hängt .pdf an, wo es fehlt
  const name = attachmentFilename(raw);
  const ohnePdf = name.replace(/\.pdf$/i, "");
  if (typ === "pdf") return name;
  return muster.test(ohnePdf) ? ohnePdf : `${ohneAnhangEndung(ohnePdf)}${endung}`;
}

/** Legt die geprüfte Datei unter der Sperre auf ihren Hash ab wie storeAttachmentFile, mit ihrem Typ */
export async function anhangAblegen(tx: Tx, file: AttachmentFile): Promise<{ filename: string; mimeType: AnhangMime; sha256: string; size: number }> {
  const typ = typVon(file);
  if (!typ) throw new Error("Anhang ohne Prüfung abgelegt");
  const sha256 = sha256Of(file.bytes);
  await lockFileUse(tx, sha256);
  await storeFile(file.bytes);
  return { filename: anhangName(file.filename, typ), mimeType: ANHANGTYPEN[typ].mimeType, sha256, size: file.bytes.byteLength };
}
