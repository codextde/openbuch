import { istTiff } from "@haben/dokumente";
import { belegDateiname, documentFileProblem, MAX_DOCUMENT_SIZE } from "../belegdatei.ts";
import { DocumentError } from "../document-error.ts";
import { tiffUmwandeln } from "./seiten-prozess.ts";

/*
 * TIFF von Scanner und Fax: Kein Browser außer Safari zeigt es, und die Auslesung kennt es nicht. OpenBuch macht daraus ein PDF
 * und hebt das TIFF als Original am Beleg auf (openbuch_beleg_seiten), denn aufzuheben ist, was eingegangen ist (GoBD, Rz. 131).
 */

interface Datei {
  bytes: Uint8Array;
  filename: string;
}

/** Die Datei, wie sie am Beleg steht; bei einem TIFF das PDF daraus mit dem TIFF als `original`. Wirft, wenn sie kein Beleg sein kann */
export async function alsBelegdatei(file: Datei): Promise<Datei & { original?: Datei }> {
  const problem = documentFileProblem(file, true);
  if (problem) throw new DocumentError(problem.message);
  if (!istTiff(file.bytes)) return file;
  const bytes = await tiffUmwandeln(file.bytes).catch((error: unknown) => {
    throw error instanceof DocumentError ? new DocumentError(`${file.filename}: ${error.message}`) : error;
  });
  if (bytes.byteLength > MAX_DOCUMENT_SIZE) throw new DocumentError(`${file.filename}: als PDF größer als 20 MB. Teile die Seiten auf mehrere Dateien auf.`);
  return { bytes, filename: belegDateiname(file.filename.replace(/\.tiff?$/i, ""), "pdf"), original: file };
}
