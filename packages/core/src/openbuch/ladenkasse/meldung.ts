/*
 * Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO): Jede Kasse ist innerhalb eines Monats nach ihrer
 * Anschaffung, und ebenso nach dem Ende ihrer Nutzung, dem Finanzamt zu melden.
 */

export const KASSEN_ANLAESSE = ["inbetriebnahme", "aenderung", "ausserbetriebnahme"] as const;
export type KassenAnlass = (typeof KASSEN_ANLAESSE)[number];

/** Ab hier gehört auch der Wechsel der TSE zur Mitteilung (§ 146a Abs. 4 AO in der Fassung ab 2028) */
const TSE_WECHSEL_AB = "2028-01-01";

/** Derselbe Tag im nächsten Monat, höchstens dessen letzter (§ 108 AO, § 188 Abs. 2 und 3 BGB) */
export function einenMonatSpaeter(tag: string): string {
  const [jahr, monat, nummer] = tag.split("-").map(Number) as [number, number, number];
  const letzter = new Date(Date.UTC(jahr, monat + 1, 0)).getUTCDate();
  return new Date(Date.UTC(jahr, monat, Math.min(nummer, letzter))).toISOString().slice(0, 10);
}

/** Eine echte Kasse mit dem, was dem Finanzamt schon mitgeteilt ist, das Älteste zuerst; Testkassen sind nicht mitzuteilen */
export interface Meldekasse {
  /** Seit wann der Laden die Kasse hat; ab da läuft die Frist, auch wenn er später anfängt (AEAO zu § 146a, Nr. 1.16.1.2) */
  angeschafftAm: string | null;
  /** Erster Tag; null = noch nicht in Betrieb */
  inBetriebAm: string | null;
  ausserBetriebAm: string | null;
  tse: { seriennummer: string | null; inBetriebAm: string | null };
  mitgeteilt: readonly { anlass: KassenAnlass; tseSeriennummer: string | null }[];
}

/** Was von dieser Kasse noch mitzuteilen ist, mit dem letzten Tag dafür */
export function kassenMeldepflichten(
  { angeschafftAm, inBetriebAm, ausserBetriebAm, tse, mitgeteilt }: Meldekasse,
  heute: string,
): { anlass: KassenAnlass; frist: string }[] {
  if (!inBetriebAm) return [];
  const gemeldet = (anlass: KassenAnlass) => mitgeteilt.some((m) => m.anlass === anlass);
  const pflicht = (anlass: KassenAnlass, seit: string) => ({ anlass, frist: einenMonatSpaeter(seit) });
  const letzteTse = mitgeteilt.at(-1)?.tseSeriennummer;
  const seit = angeschafftAm && angeschafftAm < inBetriebAm ? angeschafftAm : inBetriebAm;
  const neueTse = heute >= TSE_WECHSEL_AB && letzteTse && letzteTse !== tse.seriennummer && !ausserBetriebAm && tse.inBetriebAm;
  return [
    ...(gemeldet("inbetriebnahme") ? [] : [pflicht("inbetriebnahme", seit)]),
    ...(ausserBetriebAm && !gemeldet("ausserbetriebnahme") ? [pflicht("ausserbetriebnahme", ausserBetriebAm)] : []),
    ...(neueTse ? [pflicht("aenderung", neueTse < TSE_WECHSEL_AB ? TSE_WECHSEL_AB : neueTse)] : []),
  ];
}
