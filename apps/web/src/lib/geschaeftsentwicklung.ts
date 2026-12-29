import type { BwaForm } from "@haben/core";

/*
 * Karte „Geschäftsentwicklung“ der Übersicht (DB-009 bis DB-014, DB-019 bis DB-023): welche Beträge an welchem Tag zählen. Die Wahl gilt je
 * Benutzer und liegt an der Karte (lib/uebersicht-karten.ts).
 */

export const ENTWICKLUNG_ANSICHTEN = ["bwa", "zahlung-netto", "leistung-netto", "leistung-brutto", "beleg-netto", "beleg-brutto"] as const;
export type EntwicklungAnsicht = (typeof ENTWICKLUNG_ANSICHTEN)[number];

export const istAnsicht = (wert: unknown): wert is EntwicklungAnsicht => (ENTWICKLUNG_ANSICHTEN as readonly unknown[]).includes(wert);

/** Was die Auswahl nennt; `bwa` folgt der Gewinnermittlung */
export function ansichtText(ansicht: EntwicklungAnsicht, form: BwaForm): string {
  switch (ansicht) {
    case "bwa":
      return form === "form43" ? "Wie die EÜR: Zahlungsdatum, brutto" : "Wie die GuV: Buchungsdatum, netto";
    case "zahlung-netto":
      return "Zahlungsdatum, netto";
    case "leistung-netto":
      return "Leistungsdatum, netto";
    case "leistung-brutto":
      return "Leistungsdatum, brutto";
    case "beleg-netto":
      return "Belegdatum, netto";
    case "beleg-brutto":
      return "Belegdatum, brutto";
  }
}

/** Ein Satz unter dem Diagramm: was in den Beträgen steckt */
export function ansichtErklaerung(ansicht: EntwicklungAnsicht, form: BwaForm): string {
  if (ansicht === "bwa")
    return form === "form43"
      ? "Gewinnermittlung nach § 4 Abs. 3 EStG: Es zählt der Tag der Zahlung, Umsatzsteuer und Vorsteuer sind enthalten, Abschreibungen monatlich."
      : "Bilanzierung: Es zählt der Buchungstag, ob bezahlt oder nicht, ohne Umsatzsteuer, Abschreibungen monatlich.";
  if (ansicht === "zahlung-netto") return "Es zählt der Tag der Zahlung, ohne Umsatzsteuer und Zahlungen an das Finanzamt, wie das Diagramm der Auswertungen.";
  const tag = ansicht.startsWith("beleg") ? "das Datum der Rechnung oder des Belegs" : "der Tag der Leistung, ohne Angabe das Belegdatum";
  return `Es zählt ${tag}, ob bezahlt oder nicht, ${ansicht.endsWith("brutto") ? "mit" : "ohne"} Umsatzsteuer, Abschreibungen monatlich.`;
}
