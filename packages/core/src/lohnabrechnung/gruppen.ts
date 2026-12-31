import { GERINGVERDIENERGRENZE } from "../sozialversicherung/index.ts";
import { BESCHAEFTIGUNGSARTEN, type Beschaeftigungsart, type LohnStammdaten } from "./typen.ts";

/*
 * Schlüssel der Sozialversicherung, mit denen gerechnet wird (Gemeinsames Rundschreiben „Gemeinsames Meldeverfahren“, Anlagen 1
 * und 2): Personengruppe und Beitragsgruppen in der Reihenfolge Kranken-, Renten-, Arbeitslosen- und Pflegeversicherung.
 */

/** Besondere Beschäftigungen neben den drei Arten; eine kurzfristige ist zugleich ein Minijob, die übrigen sind sozialversicherungspflichtig */
export const BESCHAEFTIGUNGSGRUPPEN = {
  kurzfristig: "Kurzfristig beschäftigt",
  azubi: "Auszubildende",
  dual: "Duales Studium, praxisintegriert",
  praktikum: "Vorgeschriebenes Vor- oder Nachpraktikum",
  zwischenpraktikum: "Vorgeschriebenes Praktikum im Studium",
  werkstudent: "Werkstudent",
  schueler: "Schüler einer allgemeinbildenden Schule",
  geschaeftsfuehrung: "Geschäftsführung ohne Beteiligung",
} as const;

export type Beschaeftigungsgruppe = keyof typeof BESCHAEFTIGUNGSGRUPPEN;

export const gruppeVon = (s: LohnStammdaten): "" | Beschaeftigungsgruppe => (s.kurzfristig ? "kurzfristig" : (s.versicherung?.gruppe ?? ""));

export const beschaeftigungText = ({ art, gruppe }: { art: Beschaeftigungsart; gruppe: "" | Beschaeftigungsgruppe }): string =>
  gruppe ? BESCHAEFTIGUNGSGRUPPEN[gruppe] : BESCHAEFTIGUNGSARTEN[art];

/** Was die Schlüssel bestimmt */
export type Schluesselangaben = Pick<LohnStammdaten, "art" | "kurzfristig" | "monatsgehalt" | "kv" | "minijob" | "versicherung" | "mehrfach">;

/** null ohne Sozialversicherung */
export function personengruppe(s: Schluesselangaben): string | null {
  if (s.art === "ggf") return null;
  if (s.kurzfristig) return "110";
  if (s.art === "minijob") return "109";
  // Trägt der Betrieb die Beiträge allein, gilt ein eigener Schlüssel, auch wenn Einmaliges darüber führt (Anlage 2)
  if (s.versicherung?.ausbildung && s.versicherung.rv !== "frei" && s.monatsgehalt <= GERINGVERDIENERGRENZE) return "121";
  return s.versicherung?.personengruppe ?? "101";
}

/**
 * Beschäftigte in allen Zweigen (1111), freiwillig Versicherte, deren Beitrag der Arbeitgeber abführt (9111), privat Versicherte
 * ohne KV und PV (0110); weiterer Minijob neben der Hauptbeschäftigung ohne AV (1101). Im Minijob der Pauschalbeitrag zur KV, wenn
 * gesetzlich versichert (6, sonst 0), RV voll oder nach Befreiung pauschal (1 oder 5). Kurzfristig alles 0. Ermäßigter Beitrag zur KV
 * 3, nur der Anteil des Betriebs 3 in der RV und 2 in der AV, frei 0.
 */
export function beitragsgruppen(s: Schluesselangaben): string | null {
  if (s.art === "ggf") return null;
  if (s.kurzfristig) return "0000";
  if (s.art === "minijob") return `${s.kv.art === "gesetzlich" ? 6 : 0}${s.minijob.rvBefreit ? 5 : 1}00`;
  const v = s.versicherung;
  const gesetzlich = s.kv.art === "gesetzlich" && v?.kv !== "frei";
  const kv = !gesetzlich ? 0 : s.kv.art === "gesetzlich" && s.kv.freiwillig ? 9 : v?.kv === "ermaessigt" ? 3 : 1;
  const rv = { voll: 1, arbeitgeber: 3, befreit: 0, frei: 0 }[v?.rv ?? "voll"];
  const av = s.mehrfach?.ohneAv ? 0 : { voll: 1, arbeitgeber: 2, frei: 0 }[v?.av ?? "voll"];
  return `${kv}${rv}${av}${gesetzlich ? 1 : 0}`;
}
