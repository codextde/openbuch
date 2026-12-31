import { formatDate } from "./format.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";
import { qrSvg } from "./qr.ts";

/* Etiketten für Anlagen: 24 je Blatt DIN A4, 70 × 37 mm, das gängige Maß für Drucker-Etiketten ohne Rand dazwischen */

export interface AnlagenEtikett {
  name: string;
  inventarnummer: string | null;
  /** Seriennummer oder Standort, klein unter dem Namen */
  zusatz: string;
  /** Adresse der Anlage in OpenBuch; der QR-Code führt dorthin, nach dem Anmelden */
  adresse: string;
}

export function buildAnlagenEtikettenPdf(firma: string, etiketten: readonly AnlagenEtikett[], heute: string): Promise<Uint8Array> {
  const data = {
    docTitle: `Anlagen-Etiketten ${formatDate(heute)}`,
    author: printableText(firma),
    firma: printableText(firma),
    etiketten: etiketten.map((e) => ({
      name: printableText(e.name),
      nummer: e.inventarnummer ? printableText(e.inventarnummer) : null,
      zusatz: printableText(e.zusatz),
      qr: qrSvg(e.adresse),
      qrText: `QR-Code zur Anlage ${printableText(e.name)}`,
    })),
  };
  return renderBlattPdf("anlagen-etiketten.typ", data, heute, "Anlagen-Etiketten", {});
}
