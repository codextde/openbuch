/** Monate ohne Kontoauszug zwischen dem ersten Auszug und dem letzten vollen Monat, als YYYY-MM */
export function fehlendeAuszugsmonate(auszuege: readonly { periodFrom: string; periodTo: string }[], heute: string): string[] {
  const erster = auszuege.map((a) => a.periodFrom).sort()[0];
  if (!erster) return [];
  const start = laufend(erster);
  const monate = Array.from({ length: Math.max(laufend(heute) - start, 0) }, (_, i) => start + i);
  // Ein Auszug deckt den Monat ab, sobald er in ihm endet oder über ihn hinausreicht
  return monate.filter((m) => !auszuege.some((a) => laufend(a.periodFrom) <= m && laufend(a.periodTo) >= m)).map(monatsname);
}

/** Monate seit dem Jahr 0 */
function laufend(tag: string): number {
  const [jahr, monat] = tag.split("-").map(Number) as [number, number];
  return jahr * 12 + monat - 1;
}

const monatsname = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
