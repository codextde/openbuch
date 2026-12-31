import { istTiff } from "@haben/dokumente";
import { belegDateiname, documentFileProblem, MAX_DOCUMENT_SIZE } from "../belegdatei.ts";
import { DocumentError } from "../document-error.ts";
import { tiffUmwandeln } from "./seiten-prozess.ts";
import { VoruebergehenderFehler } from "./voruebergehend.ts";

/*
 * TIFF von Scanner und Fax: Kein Browser außer Safari zeigt es, und die Auslesung kennt es nicht. OpenBuch macht daraus ein PDF
 * und hebt das TIFF als Original am Beleg auf (openbuch_beleg_seiten), denn aufzuheben ist, was eingegangen ist (GoBD, Rz. 131).
 */

interface Datei {
  bytes: Uint8Array;
  filename: string;
}

/** Das TIFF, aus dem ein PDF entstand */
export interface Original extends Datei {
  seiten: number;
}

/** Die Datei, wie sie am Beleg steht; bei einem TIFF das PDF daraus mit dem TIFF als `original`. Wirft, wenn sie kein Beleg sein kann */
export async function alsBelegdatei(file: Datei): Promise<Datei & { original?: Original }> {
  const problem = documentFileProblem(file, true);
  if (problem) throw new DocumentError(problem.message);
  if (!istTiff(file.bytes)) return file;
  const { pdf: bytes, seiten } = await tiffUmwandeln(file.bytes).catch((error: unknown) => {
    if (!(error instanceof DocumentError)) throw error;
    const Art = error instanceof VoruebergehenderFehler ? VoruebergehenderFehler : DocumentError;
    throw new Art(`${file.filename}: ${error.message}`);
  });
  if (bytes.byteLength > MAX_DOCUMENT_SIZE) throw new DocumentError(`${file.filename}: als PDF größer als 20 MB. Teile die Seiten auf mehrere Dateien auf.`);
  return { bytes, filename: belegDateiname(file.filename.replace(/\.tiff?$/i, ""), "pdf"), original: { ...file, seiten } };
}
