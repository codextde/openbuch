import { type Kassenbon, kassenbonZeilen } from "@haben/core";
import { renderBlattPdf } from "../pdf.ts";
import { printableText } from "../printable-text.ts";
import { qrSvg } from "../qr.ts";

/** Druckfertige Zeilen für templates/kassenbon.typ; der QR-Code ist groß genug für die empfohlenen 3 cm (DSFinV-K, Anhang I) */
export function kassenbonPdfData(bon: Kassenbon) {
  const firma = printableText(bon.firma.name.trim());
  const zeilen = kassenbonZeilen(bon).map((z) => {
    if (z.art === "qr") return { art: z.art, svg: qrSvg(z.daten) };
    if (z.art === "text") return { ...z, text: printableText(z.text) };
    return z.art === "paar" ? { ...z, links: printableText(z.links), rechts: printableText(z.rechts) } : z;
  });
  return {
    docTitle: `Kassenbeleg ${bon.nummer} ${firma}`.trim(),
    author: firma,
    qrAlt: "QR-Code mit den Angaben der technischen Sicherheitseinrichtung",
    titel: zeilen.findIndex((z) => z.art === "text" && z.stil === "titel"),
    zeilen,
  };
}

export const buildKassenbonPdf = (bon: Kassenbon): Promise<Uint8Array> =>
  renderBlattPdf("kassenbon.typ", kassenbonPdfData(bon), bon.ende.slice(0, 10), "Kassenbeleg", {});
