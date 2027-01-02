import { type Bonzeile, type Kassenbon, kassenbonZeilen, type Tagesabschluss, tagesabschlussZeilen } from "@haben/core";
import { renderBlattPdf } from "../pdf.ts";
import { printableText } from "../printable-text.ts";
import { qrSvg } from "../qr.ts";

/** Druckfertige Zeilen für templates/kassenbon.typ; der QR-Code ist groß genug für die empfohlenen 3 cm (DSFinV-K, Anhang I) */
function pdfData(titel: string, name: string, bonzeilen: readonly Bonzeile[]) {
  const firma = printableText(name.trim());
  const zeilen = bonzeilen.map((z) => {
    if (z.art === "qr") return { art: z.art, svg: qrSvg(z.daten) };
    if (z.art === "text") return { ...z, text: printableText(z.text) };
    return z.art === "paar" ? { ...z, links: printableText(z.links), rechts: printableText(z.rechts) } : z;
  });
  return {
    docTitle: `${titel} ${firma}`.trim(),
    author: firma,
    qrAlt: "QR-Code mit den Angaben der technischen Sicherheitseinrichtung",
    titel: zeilen.findIndex((z) => z.art === "text" && z.stil === "titel"),
    zeilen,
  };
}

export const kassenbonPdfData = (bon: Kassenbon) => pdfData(`Kassenbeleg ${bon.nummer}`, bon.firma.name, kassenbonZeilen(bon));

export const buildKassenbonPdf = (bon: Kassenbon): Promise<Uint8Array> =>
  renderBlattPdf("kassenbon.typ", kassenbonPdfData(bon), bon.ende.slice(0, 10), "Kassenbeleg", {});

/** Tagesabschluss auf demselben Papier wie die Belege */
export const buildTagesabschlussPdf = (a: Tagesabschluss): Promise<Uint8Array> =>
  renderBlattPdf(
    "kassenbon.typ",
    pdfData(`Tagesabschluss ${a.zNummer}`, a.firma.name, tagesabschlussZeilen(a)),
    a.erstelltAm.slice(0, 10),
    "Tagesabschluss",
    {},
  );
