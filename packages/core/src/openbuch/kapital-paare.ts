import { KAPITAL_KONTEN } from "../gruendung.ts";
import { INHABERKAPITAL } from "../inhaberkapital.ts";
import type { Kontenrahmen } from "../posting.ts";
import { VORTRAG_ACCOUNTS } from "../vortrag.ts";
import { GENOSSENSCHAFT_PAARE } from "./genossenschaft.ts";
import { ERGEBNISVORTRAG, GESELLSCHAFTERKONTEN, MITUNTERNEHMER_KONTEN, VERWENDUNG } from "./gesellschafterkonten.ts";

/*
 * Konten des Kapitals gleicher Rolle in SKR03 und SKR04, für den Vortrag einer Bilanz in den anderen Kontenrahmen: gezeichnetes
 * Kapital, Kapital des Inhabers und der Gesellschafter, Geschäftsguthaben, Ergebnisvorträge und die übrigen Bestandskonten ohne
 * eigene Rolle in posting.ts (DATEV-Kontenrahmen 2026, Art.-Nr. 11174 und 11175).
 */

type Paar = [skr03: string, skr04: string];

/** Texte an derselben Stelle zweier gleich gebauter Objekte */
const texte = (a: object, b: object): Paar[] =>
  Object.entries(a).flatMap(([key, wert]) => {
    const gegen = (b as Record<string, unknown>)[key];
    if (typeof wert === "string" && typeof gegen === "string") return [[wert, gegen] satisfies Paar];
    return wert && gegen && typeof wert === "object" && typeof gegen === "object" ? texte(wert, gegen) : [];
  });

const rollen = (konten: Record<Kontenrahmen, object>): Paar[] => texte(konten.SKR03, konten.SKR04);

export const KAPITAL_PAARE: readonly Paar[] = [
  ...rollen(KAPITAL_KONTEN),
  ...rollen(VORTRAG_ACCOUNTS),
  [INHABERKAPITAL.SKR03, INHABERKAPITAL.SKR04],
  ...rollen(GESELLSCHAFTERKONTEN),
  ...rollen(MITUNTERNEHMER_KONTEN),
  ...rollen(ERGEBNISVORTRAG),
  ...GENOSSENSCHAFT_PAARE,
  // Die Ergebnisverwendung hat in beiden Kontenrahmen dieselben Nummern
  ...Object.values(VERWENDUNG).flatMap(({ vollhafter, teilhafter }): Paar[] => [
    [vollhafter, vollhafter],
    [teilhafter, teilhafter],
  ]),
  // Offene Ausschüttungen und Steuerrückstellungen
  ["0755", "3519"],
  ["0955", "3020"],
];
