import { type Cents, formatEuro } from "@haben/core";
import { formatDate } from "./format.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";

/*
 * Eigenbeleg für eine Ausgabe, zu der es keinen Beleg gibt, etwa weil er verloren ging oder der Automat keinen druckt. Ein
 * Blatt A4 mit den Angaben eines Belegs nach GoBD (BMF vom 28.11.2019, Rz. 77) und dem Grund, warum das Original fehlt.
 * Vorsteuer gibt es daraus nicht (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG). templates/eigenbeleg-kasse.typ setzt.
 */

export interface Eigenbeleg {
  firma: { name: string; strasse: string; plz: string; ort: string };
  datum: string;
  /** Ohne Vorzeichen */
  betrag: Cents;
  empfaenger: string;
  wofuer: string;
  /** Warum es keinen Beleg gibt */
  grund: string;
  /** „Girokonto, Abbuchung am 12.03.2026“ oder „Bar aus der Kasse“ */
  zahlung: string;
  erstelltAm: Date;
  erstelltVon: string;
}

const zeitFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Berlin" });
const tagFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });
const druckbar = (text: string) => printableText(text.trim());

/** Druckfertige Texte für templates/eigenbeleg-kasse.typ; ein Wert null ist eine Zeile zum Ausfüllen */
export function eigenbelegPdfData(b: Eigenbeleg) {
  const firma = druckbar(b.firma.name);
  const wer = druckbar(b.erstelltVon);
  return {
    docTitle: `Eigenbeleg ${formatDate(b.datum)} ${druckbar(b.empfaenger)}`,
    author: firma,
    title: "Eigenbeleg",
    company: [firma, druckbar(b.firma.strasse), druckbar(`${b.firma.plz} ${b.firma.ort}`)].filter((line) => line !== ""),
    rows: [
      { label: "Datum", value: formatDate(b.datum) },
      { label: "Betrag", value: formatEuro(b.betrag) },
      { label: "Bezahlt an", value: druckbar(b.empfaenger) || null },
      { label: "Wofür", value: druckbar(b.wofuer) || null },
      { label: "Zahlung", value: druckbar(b.zahlung) },
      { label: "Warum ohne Beleg", value: druckbar(b.grund) || null },
      { label: "Vorsteuer", value: "Keine, dafür bräuchte es eine Rechnung" },
    ],
    signature: ["Ort, Datum", "Name", "Unterschrift"],
    created: `Erstellt am ${zeitFormat.format(b.erstelltAm)}${wer ? ` von ${wer}` : ""}`,
  };
}

export function buildEigenbelegPdf(beleg: Eigenbeleg): Promise<Uint8Array> {
  return renderBlattPdf("eigenbeleg-kasse.typ", eigenbelegPdfData(beleg), tagFormat.format(beleg.erstelltAm), "Eigenbeleg", {});
}
