import type { WortZiel } from "../../routes/_app/belege/-beleg-wort.ts";

/* Welches Feld des Belegformulars gerade den Fokus bekam: Dahin geht das nächste Wort aus der Vorschau. */

/** `data-fund` am Feld, wie die Fundstellen es nennen */
const FELDER: Record<string, WortZiel> = {
  supplierName: "lieferant",
  invoiceNumber: "nummer",
  documentDate: "datum",
  dueDate: "faellig",
  serviceFrom: "von",
  serviceTo: "bis",
  supplierUstId: "ustId",
  gesamt: "gesamt",
};

/** Null für alles, was kein Feld zum Übernehmen ist, auch Knöpfe neben einem Feld */
export function zielVonFeld(feld: Element): WortZiel | null {
  if (!feld.matches("#beleg-form :is(input, textarea)")) return null;
  if (feld.closest("details")?.querySelector("#beleg-notiz")) return "notiz";
  const position = feld.closest<HTMLElement>("[data-position]")?.dataset.position;
  if (position) {
    if (feld.closest(".position-text")) return `text:${Number(position)}`;
    return feld.closest(".position-betrag") ? `betrag:${Number(position)}` : null;
  }
  const fund = feld.closest<HTMLElement>("[data-fund]")?.dataset.fund ?? "";
  return fund.startsWith("steuer-") ? `satz:${Number(fund.slice("steuer-".length))}` : (FELDER[fund] ?? null);
}
