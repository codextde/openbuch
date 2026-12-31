import { type Cents, formatEuro, monatsname } from "@haben/core";
import { formatDate } from "./format.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";

/* Quittung über bar ausgezahlten Lohn zum Unterschreiben (§ 368 BGB), auf dem Blatt des Eigenbelegs der Kasse */

export interface Lohnquittung {
  firma: { name: string; strasse: string; plz: string; ort: string };
  mitarbeiter: string;
  jahr: number;
  monat: number;
  betrag: Cents;
  /** Tag der Auszahlung */
  datum: string;
  /** Laufende Nummer im Kassenbuch */
  kassenNummer: number;
}

export function lohnquittungPdfData(q: Lohnquittung) {
  const firma = printableText(q.firma.name.trim());
  const name = printableText(q.mitarbeiter);
  return {
    docTitle: `Quittung Lohn ${monatsname(q.jahr, q.monat)} ${name}`,
    author: firma,
    title: "Quittung",
    company: [firma, printableText(q.firma.strasse.trim()), printableText(`${q.firma.plz} ${q.firma.ort}`.trim())].filter((zeile) => zeile !== ""),
    rows: [
      { label: "Empfänger", value: name },
      { label: "Für", value: `Lohn ${monatsname(q.jahr, q.monat)} laut Abrechnung` },
      { label: "Betrag", value: formatEuro(q.betrag) },
      { label: "Ausgezahlt am", value: formatDate(q.datum) },
      { label: "Nummer im Kassenbuch", value: String(q.kassenNummer) },
      { label: "Bestätigung", value: "Ich habe den Betrag bar und vollständig erhalten." },
    ],
    signature: ["Ort, Datum", `Unterschrift ${name}`],
    created: `Erstellt am ${formatDate(q.datum)}`,
  };
}

export const buildLohnquittungPdf = (q: Lohnquittung): Promise<Uint8Array> =>
  renderBlattPdf("eigenbeleg-kasse.typ", lohnquittungPdfData(q), q.datum, "Quittung", {});
