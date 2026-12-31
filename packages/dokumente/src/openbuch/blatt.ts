import { formatDate } from "../format.ts";
import { renderBlattPdf } from "../pdf.ts";
import { printableText } from "../printable-text.ts";

/* Schlichtes Blatt als PDF/A-3b (templates/openbuch-blatt.typ), etwa Prüfbericht zu einer E-Rechnung und Eigenbeleg */

export interface Blatt {
  titel: string;
  firma: { name: string; strasse: string; plz: string; ort: string };
  einleitung?: string;
  angaben: { name: string; wert: string }[];
  abschnitte?: {
    titel: string;
    punkte: { kopf?: string; text: string; zusatz?: string }[];
    /** Zum Ausfüllen: ein bekannter Wert, eine leere Linie oder Kästchen zum Ankreuzen */
    felder?: { name: string; wert?: string; auswahl?: string[] }[];
  }[];
  unterschrift?: string[];
  /** Tag, an dem das Blatt erstellt ist (ISO) */
  stand: string;
}

export function blattDaten(b: Blatt) {
  const firma = printableText(b.firma.name.trim());
  const ort = `${b.firma.plz} ${b.firma.ort}`.trim();
  return {
    docTitle: printableText(b.titel),
    author: firma,
    title: printableText(b.titel),
    company: [firma, printableText(b.firma.strasse.trim()), printableText(ort)].filter((zeile) => zeile !== ""),
    intro: printableText(b.einleitung ?? ""),
    rows: b.angaben.map((a) => ({ label: a.name, value: printableText(a.wert) })),
    sections: (b.abschnitte ?? []).map((s) => ({
      title: s.titel,
      items: s.punkte.map((p) => ({ head: printableText(p.kopf ?? ""), text: printableText(p.text), note: printableText(p.zusatz ?? "") })),
      fields: (s.felder ?? []).map((f) => ({ label: f.name, value: printableText(f.wert ?? ""), options: f.auswahl ?? [] })),
    })),
    signature: b.unterschrift ?? [],
    created: `erstellt am ${formatDate(b.stand)}`,
  };
}

export const blattPdf = (b: Blatt): Promise<Uint8Array> => renderBlattPdf("openbuch-blatt.typ", blattDaten(b), b.stand, b.titel, {});
