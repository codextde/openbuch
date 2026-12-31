import { type Abwesenheit, anTag } from "./arten.ts";
import { tageVon, wochenplan, wochentagAbMontag } from "./tage.ts";

/*
 * Kinderkrankengeld (§ 45 SGB V, https://www.gesetze-im-internet.de/sgb_5/__45.html): Arbeitstage im Kalenderjahr je Kind und
 * insgesamt, für Alleinerziehende das Doppelte. Bis 2026 gelten nach Abs. 2a mehr Tage, ab 2027 wieder die aus Abs. 2.
 */

const TAGE = { mehr: { jeKind: 15, gesamt: 35 }, normal: { jeKind: 10, gesamt: 25 } };
/** Das Kind hat das zwölfte Lebensjahr noch nicht vollendet, außer es ist behindert und auf Hilfe angewiesen */
export const KIND_KRANK_ALTER = 12;

export const kindKrankTageJeKind = (jahr: number): { jeKind: number; gesamt: number } => (jahr >= 2024 && jahr <= 2026 ? TAGE.mehr : TAGE.normal);

export interface KindKrankStand {
  jahr: number;
  jeKind: number;
  gesamt: number;
  /** Genommene Arbeitstage; `kind` ist leer, wo keins angegeben ist */
  kinder: { kind: string; tage: number }[];
  tage: number;
}

/** Genommene Tage eines Jahres; ein offenes Ende zählt bis `heute` */
export function kindKrankTage(
  jahr: number,
  abwesenheiten: readonly Abwesenheit[],
  p: { arbeitszeit: readonly number[]; feiertage: ReadonlyMap<string, string> },
  heute: string,
): KindKrankStand {
  const zeilen = abwesenheiten.filter((a) => a.art === "kind_krank");
  const tage = tageVon(`${jahr}-01-01`, `${jahr}-12-31`)
    .filter((tag) => (wochenplan(p.arbeitszeit)[wochentagAbMontag(tag)] ?? 0) > 0 && !p.feiertage.has(tag))
    .flatMap((tag) => zeilen.find((a) => anTag({ von: a.von, bis: a.bis ?? heute }, tag)) ?? [])
    .map((a) => a.angaben?.kind ?? "");
  const kinder = [...new Set(tage)].map((kind) => ({ kind, tage: tage.filter((k) => k === kind).length }));
  return { jahr, ...kindKrankTageJeKind(jahr), kinder, tage: tage.length };
}
