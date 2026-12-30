/**
 * Skonto auf eine Rechnung als Kleinunternehmer: ab Buchungsjahr 2026 auf dem neuen Konto „Erlösschmälerungen für steuerfreie Umsätze
 * nach § 19 Abs. 1 UStG“ (DATEV-Kontenrahmen 2026, SKR03 S. 28, SKR04 S. 16, Fußnote 1 „für das Buchungsjahr 2026 neu eingeführt“),
 * davor auf „Gewährte Skonti“. Dort steht auch jedes andere Skonto, deshalb entscheidet der Steuerschlüssel und nicht
 * KONTENAENDERUNGEN. Ohne Import, weil kontenaenderungen.ts diese Datei beim Laden braucht.
 */
export const SKONTO_KLEINUNTERNEHMER = {
  SKR03: { ab2026: "8707", davor: "8730" },
  SKR04: { ab2026: "4707", davor: "4730" },
} as const;

export function skontoKleinunternehmerImJahr(kontenrahmen: "SKR03" | "SKR04", zeile: { account: string; taxCode?: string | null }, jahr: number): string {
  const { ab2026, davor } = SKONTO_KLEINUNTERNEHMER[kontenrahmen];
  if (zeile.taxCode !== "KU" || (zeile.account !== ab2026 && zeile.account !== davor)) return zeile.account;
  return jahr >= 2026 ? ab2026 : davor;
}
