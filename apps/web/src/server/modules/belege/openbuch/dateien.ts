import { DocumentError } from "../document-error.ts";
import { sniff } from "../../../storage.ts";
import { seitenAlsPdf } from "./seiten-prozess.ts";

/** Ein PDF bleibt, wie es ist; aus einem Foto wird ein PDF mit einer Seite, wo nur ein PDF geht */
export async function belegdateiAlsPdf({ bytes, filename }: { bytes: Uint8Array; filename: string }): Promise<Uint8Array> {
  const typ = sniff(bytes);
  if (typ?.kind === "pdf") return bytes;
  if (!typ || typ.kind === "xml") throw new DocumentError(`${filename}: Hier gehen nur PDF, JPEG, PNG, WebP und HEIC.`);
  return seitenAlsPdf([{ art: "bild", bytes: Buffer.from(bytes).toString("base64") }], [{ quelle: 0, seite: 1, drehung: 0 }]);
}
