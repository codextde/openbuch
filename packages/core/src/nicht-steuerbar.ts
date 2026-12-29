import { FOERDERUNGEN, type Foerderung, foerderungKonto, istFoerderung } from "./foerderung.ts";
import { ACCOUNTS, type Kontenrahmen } from "./kontenplan.ts";
import { SPHAEREN_EINNAHMEN, type SphaerenEinnahme } from "./sphaeren-einnahmen.ts";

/** Einnahmen unter „Direkt buchen“ ohne Leistungsaustausch, also ohne Umsatzsteuer (direkt-kategorie.ts) */
export const NICHT_STEUERBARE_DIREKTEINNAHMEN = [
  "nichtSteuerbar",
  "kartenCashback",
  ...(Object.keys(FOERDERUNGEN) as Foerderung[]),
  ...(Object.keys(SPHAEREN_EINNAHMEN) as SphaerenEinnahme[]),
] as const;

type NichtSteuerbar = (typeof NICHT_STEUERBARE_DIREKTEINNAHMEN)[number];

export function istNichtSteuerbareDirekteinnahme(kategorie: string | null): kategorie is NichtSteuerbar {
  return kategorie !== null && NICHT_STEUERBARE_DIREKTEINNAHMEN.some((eintrag) => eintrag === kategorie);
}

/** Ertragskonto einer Einnahme ohne Leistungsaustausch */
export function nichtSteuerbaresKonto(kategorie: NichtSteuerbar, kontenrahmen: Kontenrahmen): string {
  const accounts = ACCOUNTS[kontenrahmen];
  if (istFoerderung(kategorie)) return foerderungKonto(kontenrahmen, kategorie);
  if (kategorie === "nichtSteuerbar") return accounts.schadenersatz;
  return kategorie === "kartenCashback" ? accounts.kartenCashback : accounts.sonstigeErtraege;
}
