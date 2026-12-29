// Positionen mitten in der Liste einfügen, einzeln und mehrere auf einmal (ZeilenEinfuegen.tsx)
import { alternativeInsertIndex } from "@haben/core";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import type { LineState } from "../../lib/editor-lines.ts";
import type { GeleseneZeile } from "./tabelle.ts";

/** So viele leere Positionen gehen auf einmal */
export const LEERE_MAX = 10;

/** Stelle unter der Position; im Angebot hinter den Alternativen ihrer Hauptposition, sonst risse die neue sie auseinander */
export function stelleDarunter(lines: readonly LineState[], key: number | null, quote: boolean): number {
  const index = lines.findIndex((line) => line.key === key);
  if (index < 0) return lines.length;
  if (!quote) return index + 1;
  const kinds = lines.map((line) => line.kind);
  const haupt = kinds.slice(0, index + 1).findLastIndex((kind) => kind !== "alternative");
  return alternativeInsertIndex(kinds, Math.max(haupt, 0));
}

/** Nichts eingetragen: So eine Position weicht den eingefügten */
export const istLeer = (line: LineState) =>
  [line.description, line.detail, line.itemNumber, line.unitPrice, line.discount, line.heading ?? "", line.textAfter ?? ""].every(
    (wert) => wert.trim() === "",
  ) && !line.subtotalAfter;

/** `neue` unter der Position `key` einfügen, ohne sie ans Ende */
export function darunterEinfuegen(lines: readonly LineState[], neue: readonly LineState[], key: number | null, quote: boolean): LineState[] {
  const at = stelleDarunter(lines, key, quote);
  return [...lines.slice(0, at), ...neue, ...lines.slice(at)];
}

/** Wie darunterEinfuegen; ist die Position (ohne `key` die letzte) leer, treten die neuen an ihre Stelle */
export function anstelleEinfuegen(lines: readonly LineState[], neue: readonly LineState[], key: number | null, quote: boolean): LineState[] {
  const ziel = lines.find((line) => line.key === key) ?? lines.at(-1);
  const alle = darunterEinfuegen(lines, neue, ziel?.key ?? null, quote);
  return neue.length > 0 && ziel && istLeer(ziel) && ziel.kind === null ? alle.filter((line) => line.key !== ziel.key) : alle;
}

/** Position aus einer gelesenen Zeile: Was die Tabelle nennt, geht dem Artikel vor */
export function positionAusZeile(zeile: GeleseneZeile, leer: LineState, uebernehmen: (line: LineState, article: ArticleOption) => LineState): LineState {
  const menge = { ...leer, quantity: zeile.quantity || leer.quantity };
  const basis = zeile.article ? uebernehmen(menge, zeile.article) : menge;
  return {
    ...basis,
    ...(zeile.itemNumber ? { itemNumber: zeile.itemNumber } : {}),
    ...(zeile.description ? { description: zeile.description } : {}),
    ...(zeile.detail ? { detail: zeile.detail } : {}),
    ...(zeile.unit ? { unit: zeile.unit } : {}),
    ...(zeile.unitPrice ? { unitPrice: zeile.unitPrice } : {}),
    ...(zeile.taxRate === null ? {} : { taxRate: zeile.taxRate }),
  };
}
