import { BESCHAEFTIGUNGSARTEN, type Beschaeftigungsart, type LohnStammdaten } from "./typen.ts";

/*
 * Schlüssel der Sozialversicherung, mit denen gerechnet wird (Gemeinsames Rundschreiben „Gemeinsames Meldeverfahren“, Anlagen 1
 * und 2): Personengruppe und Beitragsgruppen in der Reihenfolge Kranken-, Renten-, Arbeitslosen- und Pflegeversicherung.
 */

/** Besondere Beschäftigungen neben den drei Arten; eine kurzfristige ist zugleich ein Minijob */
export const BESCHAEFTIGUNGSGRUPPEN = {
  kurzfristig: "Kurzfristig beschäftigt",
} as const;

export type Beschaeftigungsgruppe = keyof typeof BESCHAEFTIGUNGSGRUPPEN;

export const gruppeVon = (s: LohnStammdaten): "" | Beschaeftigungsgruppe => (s.kurzfristig ? "kurzfristig" : "");

export const beschaeftigungText = ({ art, gruppe }: { art: Beschaeftigungsart; gruppe: "" | Beschaeftigungsgruppe }): string =>
  gruppe ? BESCHAEFTIGUNGSGRUPPEN[gruppe] : BESCHAEFTIGUNGSARTEN[art];

/** null ohne Sozialversicherung */
export function personengruppe(s: LohnStammdaten): string | null {
  if (s.art === "ggf") return null;
  if (s.kurzfristig) return "110";
  return s.art === "minijob" ? "109" : "101";
}

/**
 * Beschäftigte in allen Zweigen (1111), freiwillig Versicherte, deren Beitrag der Arbeitgeber abführt (9111), privat Versicherte
 * ohne KV und PV (0110); weiterer Minijob neben der Hauptbeschäftigung ohne AV (1101). Im Minijob der Pauschalbeitrag zur KV, wenn
 * gesetzlich versichert (6, sonst 0), RV voll oder nach Befreiung pauschal (1 oder 5). Kurzfristig alles 0.
 */
export function beitragsgruppen(s: LohnStammdaten): string | null {
  if (s.art === "ggf") return null;
  if (s.kurzfristig) return "0000";
  if (s.art === "minijob") return `${s.kv.art === "gesetzlich" ? 6 : 0}${s.minijob.rvBefreit ? 5 : 1}00`;
  const gesetzlich = s.kv.art === "gesetzlich";
  const kv = s.kv.art === "privat" ? 0 : s.kv.freiwillig ? 9 : 1;
  return `${kv}1${s.mehrfach?.ohneAv ? 0 : 1}${gesetzlich ? 1 : 0}`;
}
