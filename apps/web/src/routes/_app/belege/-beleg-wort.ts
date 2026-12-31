import { ohneUnsichtbares, parseDateSearch, parseEuro } from "@haben/core";
import { betragImText, tageImText, tagImText, ustIdImText } from "../../../openbuch/belege/wortwert.ts";
import { saetzeOhnePosition } from "./-beleg-pruefung.ts";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/**
 * Das Feld, das ein gewähltes Wort oder ein Rahmen in der Vorschau füllt (#2289): Lieferant, Rechnungsnummer, Belegdatum,
 * Gesamt laut Beleg oder die Umsatzsteuer laut Beleg eines Satzes (`satz:1900` für 19 %), dazu Fälligkeit, Leistung, USt-IdNr.
 * und Notiz, Beschreibung und Betrag einer Position (`text:3` mit ihrem Schlüssel) und die IBAN (`iban`), die nicht im
 * Formular steht, sondern in den Zahlungsangaben (-beleg-wort-vorschau.tsx)
 */
export type WortZiel =
  | "lieferant"
  | "nummer"
  | "datum"
  | "faellig"
  | "von"
  | "bis"
  | "ustId"
  | "notiz"
  | "iban"
  | "gesamt"
  | `satz:${number}`
  | `text:${number}`
  | `betrag:${number}`;

/** Wie in den Feldern (`maxLength`) */
const NOTIZ_HOECHSTENS = 2000;
const BESCHREIBUNG_HOECHSTENS = 200;

/** Die Sätze, für die das Formular „Umsatzsteuer laut Beleg“ hat: aus den Positionen und ohne Position; bei § 13b keine */
export function steuerSaetze(f: DocumentFormState): number[] {
  if (f.reverseCharge) return [];
  return [...(f.saetze ?? []).map((s) => s.taxRate), ...saetzeOhnePosition(f, false)];
}

const nummerVon = (ziel: WortZiel) => Number(ziel.slice(ziel.indexOf(":") + 1));
const istTag = (ziel: WortZiel) => ziel === "datum" || ziel === "faellig" || ziel === "von" || ziel === "bis";

/**
 * Das Ziel, das gilt: das gewählte, solange das Formular ein Feld dafür hat. Verschwindet der Satz oder die Position (etwa bei
 * § 13b oder einer gelöschten Position), gilt die Rechnungsnummer; käme das Feld zurück, bliebe es dabei.
 */
export function gewaehltesZiel(gewaehlt: WortZiel, saetze: readonly number[], positionen: readonly number[] = []): WortZiel {
  if (!gewaehlt.includes(":")) return gewaehlt;
  return (gewaehlt.startsWith("satz:") ? saetze : positionen).includes(nummerVon(gewaehlt)) ? gewaehlt : "nummer";
}

/** Der Text, den das Wort oder der Rahmen in das Feld setzt; null, wenn er dafür nicht passt */
export function wortAlsWert(ziel: WortZiel, wort: string): string | null {
  // Was man im Beleg nicht sieht, soll nicht im Feld stehen. Die Zeilen eines Rahmens behält nur die Notiz
  const zeilen = wort.split(/\s*\n\s*/).map((zeile) => ohneUnsichtbares(zeile).trim());
  const text = zeilen.filter(Boolean).join(ziel === "notiz" ? "\n" : " ");
  if (text === "") return null;
  if (istTag(ziel)) return parseDateSearch(text) ?? tagImText(text);
  if (ziel === "ustId") return ustIdImText(text);
  if (ziel !== "gesamt" && !ziel.startsWith("satz:") && !ziel.startsWith("betrag:")) return text;
  // „3 420,00“ sind drei Stück zu 420, nicht 3.420: Ein Betrag mit Leerzeichen gilt nicht als Ganzes
  return parseEuro(text) !== null && !/\d\s+\d/.test(text) ? text : betragImText(text);
}

/**
 * Trägt das Wort in das Feld des Formulars ein. Gibt false zurück, wenn es nicht geht: Das Wort passt nicht, die
 * Felder sind gesperrt (Auslesung, Speichern) oder die Umsatzsteuer dieses Satzes steht im Formular nicht.
 */
export function eintragenWort(f: DocumentFormState, ziel: WortZiel, wort: string): boolean {
  if (f.fieldsDisabled) return false;
  if (ziel === "von" || ziel === "bis") {
    // Ein Rahmen um „01.12.2026 – 10.12.2026“ nennt beide Tage
    const [von, bis, ...mehr] = tageImText(wort);
    if (von && bis && mehr.length === 0) {
      f.touch(f.setServiceFrom)(von);
      f.touch(f.setServiceTo)(bis);
      return true;
    }
  }
  const text = wortAlsWert(ziel, wort);
  if (text === null || ziel === "iban") return false;
  if (ziel === "lieferant") f.touch(f.typeSupplierName)(text);
  else if (ziel === "nummer") f.touch(f.setInvoiceNumber)(text);
  else if (ziel === "datum") f.touch(f.setDocumentDate)(text);
  else if (ziel === "faellig") f.touch(f.setDueDate)(text);
  else if (ziel === "von") f.touch(f.setServiceFrom)(text);
  else if (ziel === "bis") f.touch(f.setServiceTo)(text);
  else if (ziel === "ustId") f.touch(f.setSupplierUstId)(text);
  else if (ziel === "notiz") {
    // Was schon dasteht, bleibt: Eine Notiz sammelt mehrere Stellen
    f.touch(f.setNote)([f.note.trimEnd(), text].filter(Boolean).join("\n").slice(0, NOTIZ_HOECHSTENS));
    f.setNotizOffen(true);
  } else if (ziel === "gesamt") f.touch(f.setGesamt)(text);
  else if (!ziel.startsWith("satz:")) {
    const key = nummerVon(ziel);
    if (!f.positionen.some((p) => p.key === key)) return false;
    f.updatePosition(key, ziel.startsWith("text:") ? { description: text.slice(0, BESCHREIBUNG_HOECHSTENS) } : { betrag: text });
  } else {
    // Wie im Feld „laut Beleg“ der Summen: Die Steuer, die man einträgt, gilt statt der gerechneten
    const satz = nummerVon(ziel);
    if (!steuerSaetze(f).includes(satz)) return false;
    f.steuerGehalten.current.delete(satz);
    f.setSteuerLautBeleg((prev) => ({ ...prev, [satz]: text }));
    f.setDirty(true);
  }
  return true;
}
