const zwei = (n: number) => String(n).padStart(2, "0");

/** Erster und letzter Tag des Monats, JJJJ-MM-TT */
export function monatsgrenzen(jahr: number, monat: number): { erster: string; letzter: string } {
  const tage = new Date(Date.UTC(jahr, monat, 0)).getUTCDate();
  return { erster: `${jahr}-${zwei(monat)}-01`, letzter: `${jahr}-${zwei(monat)}-${zwei(tage)}` };
}

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** „Oktober 2026“ */
export const monatsname = (jahr: number, monat: number): string => `${MONATE[monat - 1]} ${jahr}`;

const TAG_MS = 86_400_000;

/** Tage mit Arbeitszeit von `von` bis `bis`; Feiertage zählen mit, denn sie sind bezahlt. `arbeitszeit` ab Montag */
export function arbeitstageImZeitraum(von: string, bis: string, arbeitszeit: readonly number[]): number {
  const start = Date.parse(`${von}T00:00:00Z`);
  const tage = Math.round((Date.parse(`${bis}T00:00:00Z`) - start) / TAG_MS) + 1;
  return Array.from({ length: Math.max(tage, 0) }, (_, i) => (new Date(start + i * TAG_MS).getUTCDay() + 6) % 7).filter((tag) => (arbeitszeit[tag] ?? 0) > 0)
    .length;
}
