import { isDeepStrictEqual } from "node:util";
import { type Cents, type Fehlzeit, JAHRESAUSGLEICH, kalenderjahrZeitraum, monatsgrenzen } from "@haben/core";
import { inArray } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { lohnGrundlagen } from "../../db/openbuch/lohn-steuer.ts";
import type { Payslip } from "./payroll.ts";

/*
 * Womit eine festgeschriebene Abrechnung gerechnet ist und was sie nicht selbst festhält: Zeiten ohne Lohn und ein Entgelt nur
 * für ihren Monat. Ohne sie ließe sich ein gekürztes Gehalt nach einer geänderten Abwesenheit nicht von einem eingetragenen
 * unterscheiden.
 */

export interface Grundlage {
  fehlzeiten: readonly Fehlzeit[];
  entgelt: Cents | null;
}

/** Zeiten ohne Lohn, auf den Zeitraum begrenzt und geordnet */
const imZeitraum = (zeiten: readonly Fehlzeit[], von: string, bis: string): Fehlzeit[] =>
  zeiten
    .filter((z) => z.von <= bis && (z.bis === null || z.bis >= von))
    .map((z) => ({ art: z.art, von: z.von < von ? von : z.von, bis: z.bis === null || z.bis > bis ? bis : z.bis }))
    .toSorted((a, b) => a.von.localeCompare(b.von) || a.art.localeCompare(b.art));

export async function speichereGrundlage(tx: Tx, p: Pick<Payslip, "id" | "year" | "month">, g: Grundlage): Promise<void> {
  const fehlzeiten = imZeitraum(g.fehlzeiten, kalenderjahrZeitraum(p.year).von, monatsgrenzen(p.year, p.month).letzter);
  await tx.insert(lohnGrundlagen).values({ id: p.id, fehlzeiten, entgelt: g.entgelt });
}

/** Je Abrechnung ihre Grundlage; wer vor dieser Tabelle festgeschrieben ist, hat keine */
export async function ladeGrundlagen(q: Db | Tx, payslipIds: readonly string[]): Promise<Map<string, Grundlage>> {
  if (payslipIds.length === 0) return new Map();
  const zeilen = await q
    .select()
    .from(lohnGrundlagen)
    .where(inArray(lohnGrundlagen.id, [...payslipIds]));
  return new Map(zeilen.map((z) => [z.id, z]));
}

export const mitAusgleich = (p: Pick<Payslip, "bestandteile">): boolean => p.bestandteile.some((b) => b.lohnart === JAHRESAUSGLEICH);

/** Die Zeiten ohne Lohn sind nicht mehr die, mit denen gerechnet ist; der Jahresausgleich im Dezember hängt an denen des ganzen Jahres */
export function andereFehlzeiten(p: Pick<Payslip, "year" | "month" | "bestandteile">, g: Grundlage, heute: readonly Fehlzeit[]): boolean {
  const { erster, letzter } = monatsgrenzen(p.year, p.month);
  const von = mitAusgleich(p) ? kalenderjahrZeitraum(p.year).von : erster;
  return !isDeepStrictEqual(imZeitraum(g.fehlzeiten, von, letzter), imZeitraum(heute, von, letzter));
}
