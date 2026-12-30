import { gunzipSync, unzipSync } from "fflate";
import { AmazonBusinessError } from "./http.ts";

/*
 * Amazon liefert die Rechnungen einer Lieferung als ZIP, meist noch einmal mit GZIP gepackt
 * (https://docs.business.amazon.com/docs/downloading-invoices-in-eu-and-jp-regions). Scheitert der Report, steht statt der PDFs ein JSON
 * mit dem Grund darin.
 */

export interface AmazonRechnungsdatei {
  name: string;
  bytes: Uint8Array;
}

/** Entpackt höchstens so viel; ein Beleg selbst darf 20 MB haben */
const MAX_ENTPACKT = 60 * 1024 * 1024;
const MAX_DATEIEN = 50;

const beginnt = (bytes: Uint8Array, ...kopf: number[]): boolean => kopf.every((b, i) => bytes[i] === b);
const istPdf = (bytes: Uint8Array): boolean => beginnt(bytes, 0x25, 0x50, 0x44, 0x46);

/** Länge des Inhalts laut den letzten vier Bytes einer GZIP-Datei */
const gzipLaenge = (bytes: Uint8Array): number => new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(0, true);

function auspacken(bytes: Uint8Array): Uint8Array {
  if (!beginnt(bytes, 0x1f, 0x8b)) return bytes;
  if (bytes.length < 18 || gzipLaenge(bytes) > MAX_ENTPACKT) throw new AmazonBusinessError("Die Rechnungsdatei von Amazon ist zu groß oder beschädigt.", 0);
  return gunzipSync(bytes);
}

function ausZip(bytes: Uint8Array): AmazonRechnungsdatei[] {
  // Zählen beim Lesen des Inhaltsverzeichnisses, bevor etwas entpackt ist
  const stand = { anzahl: 0, groesse: 0 };
  const dateien = unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (name.endsWith("/")) return false;
      stand.anzahl++;
      stand.groesse += originalSize;
      if (stand.anzahl > MAX_DATEIEN || stand.groesse > MAX_ENTPACKT) throw new AmazonBusinessError("Die Rechnungsdatei von Amazon ist zu groß.", 0);
      return true;
    },
  });
  return Object.entries(dateien).map(([name, inhalt]) => ({ name: name.split("/").at(-1)!, bytes: inhalt }));
}

/** Der Grund aus einem JSON, das statt der Rechnung kam */
function meldung(bytes: Uint8Array): string | null {
  try {
    const daten = JSON.parse(new TextDecoder().decode(bytes.subarray(0, 10_000))) as { errorMessage?: unknown };
    return typeof daten.errorMessage === "string" ? daten.errorMessage.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** Die PDFs aus einem Report, ohne die übrigen Dateien darin */
export function amazonRechnungsdateien(roh: Uint8Array): AmazonRechnungsdatei[] {
  const bytes = auspacken(roh);
  const alle = istPdf(bytes) ? [{ name: "Rechnung.pdf", bytes }] : beginnt(bytes, 0x50, 0x4b) ? ausZip(bytes) : [{ name: "", bytes }];
  const pdfs = alle.filter((d) => istPdf(d.bytes));
  if (pdfs.length > 0) return pdfs;
  const grund = alle.map((d) => meldung(d.bytes)).find((text) => text !== null);
  throw new AmazonBusinessError(grund ? `Amazon gibt die Rechnung nicht heraus: ${grund}` : "Amazon hat keine PDF-Rechnung geliefert.", 0);
}
