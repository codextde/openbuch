import { cashEntryLabel, parseEuro, type Rechtsform } from "@haben/core";
import { normalize } from "../../lib/combobox.ts";
import type { getCashBook } from "../../server/functions/cash.ts";

/* Liste der Kasse durchsuchen und eingrenzen; CSV und PDF enthalten immer alle Zeilen */

export type Kassenzeile = Awaited<ReturnType<typeof getCashBook>>["entries"][number];

export interface KassenFilter {
  suche: string;
  richtung: "" | "einnahmen" | "ausgaben";
  nachweis: "" | "mit" | "ohne";
  /** Bezeichnung der Art, wie sie in der Zeile steht */
  art: string;
  storniertes: boolean;
}

export const OHNE_FILTER: KassenFilter = { suche: "", richtung: "", nachweis: "", art: "", storniertes: true };

export const artDerZeile = (e: Pick<Kassenzeile, "kind" | "amount" | "reversesId">, rechtsform: Rechtsform) =>
  cashEntryLabel(e.kind, rechtsform, e.amount < 0 && !e.reversesId);

/** Beleg, Rechnung oder angehängte Datei liegt vor */
export const hatNachweis = (e: Pick<Kassenzeile, "files" | "sourceDocumentId" | "invoiceId">) =>
  e.files.length > 0 || e.sourceDocumentId !== null || e.invoiceId !== null;

function passtZurSuche(e: Kassenzeile, suche: string, rechtsform: Rechtsform): boolean {
  const text = normalize(suche.trim());
  if (!text) return true;
  const betrag = parseEuro(suche);
  if (betrag !== null && Math.abs(e.amount) === Math.abs(betrag)) return true;
  const felder = [String(e.number), e.text, artDerZeile(e, rechtsform), e.invoiceNumber, e.documentNumber, e.partnerName];
  return felder.some((f) => f && normalize(f).includes(text));
}

export function gefilterteZeilen(zeilen: readonly Kassenzeile[], f: KassenFilter, rechtsform: Rechtsform): Kassenzeile[] {
  return zeilen.filter(
    (e) =>
      (f.storniertes || !(e.reversed || e.reversesId)) &&
      (f.richtung === "" || e.amount > 0 === (f.richtung === "einnahmen")) &&
      (f.nachweis === "" || hatNachweis(e) === (f.nachweis === "mit")) &&
      (f.art === "" || artDerZeile(e, rechtsform) === f.art) &&
      passtZurSuche(e, f.suche, rechtsform),
  );
}
