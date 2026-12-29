import type { TextLine } from "@haben/core";
import type { Befund, IncomingInvoice } from "@haben/dokumente";
import { formatEuro } from "@haben/core";

/*
 * ZUGFeRD: Sagt das PDF dasselbe wie die eingebettete XML-Datei? Rechtlich gilt die XML-Datei, gelesen wird das PDF. Verglichen
 * werden nur Nummer, Betrag und IBAN, und nur, wenn das PDF Text enthält; fehlt ein Wert, ist das ein Anlass zum Nachsehen.
 */

const nurZeichen = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Beträge des PDF als Ziffernfolge ohne Trenner: 1.234,56 und 1,234.56 ergeben beide 123456 */
const ziffern = (text: string) =>
  new Set((text.match(/\d[\d.,'\u00a0 ]*\d/g) ?? []).flatMap((z) => [z, ...z.split(/[\u00a0 ]+/)]).map((z) => z.replace(/\D/g, "")));

const IBAN = /[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]{4}){3,7}(?:[ \u00a0]?[A-Z0-9]{1,3})?/g;

const befund = (feld: string, wert: string, text: string, tun: string): Befund => ({
  regel: "PDF",
  stufe: "warnung",
  gruppe: "lesbar",
  feld,
  wert,
  text,
  tun,
  vorsteuer: false,
});

export function pdfAbweichungen(rechnung: Pick<IncomingInvoice, "number" | "gross" | "currency" | "iban">, zeilen: readonly TextLine[] | null): Befund[] {
  if (!zeilen?.length) return [];
  const text = zeilen.map((z) => z.text).join("\n");
  const zeichen = nurZeichen(text);
  const betrag = String(Math.abs(rechnung.gross)).padStart(3, "0");
  const ibans = (text.toUpperCase().match(IBAN) ?? []).map(nurZeichen);
  const iban = rechnung.iban ? nurZeichen(rechnung.iban) : null;
  const betragText = rechnung.currency === "EUR" ? formatEuro(rechnung.gross) : `${(rechnung.gross / 100).toFixed(2)} ${rechnung.currency}`;
  return [
    ...(rechnung.number && !zeichen.includes(nurZeichen(rechnung.number))
      ? [
          befund(
            "Rechnungsnummer",
            rechnung.number,
            "Diese Nummer aus den Daten der E-Rechnung steht nicht im PDF.",
            "Vergleiche beide. Es gelten die Daten der E-Rechnung, nicht das PDF.",
          ),
        ]
      : []),
    ...(ziffern(text).has(betrag)
      ? []
      : [
          befund(
            "Gesamt",
            betragText,
            "Dieser Betrag aus den Daten der E-Rechnung steht nicht im PDF.",
            "Vergleiche beide, bevor du bezahlst. Es gelten die Daten der E-Rechnung, nicht das PDF.",
          ),
        ]),
    // Im Text klebt manchmal das nächste Wort an der IBAN: Der Anfang entscheidet
    ...(iban && ibans.length > 0 && !ibans.some((i) => i.startsWith(iban) || iban.startsWith(i))
      ? [
          befund(
            "IBAN",
            rechnung.iban!,
            "Das PDF nennt eine andere IBAN als die Daten der E-Rechnung.",
            "Überweise erst, wenn der Lieferant die IBAN auf einem dir bekannten Weg bestätigt hat.",
          ),
        ]
      : []),
  ];
}
