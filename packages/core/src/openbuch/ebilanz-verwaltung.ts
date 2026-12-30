import { OC } from "../ebilanz-kategorien.ts";

/**
 * Verwaltungsaufwand gibt es in den HGB-Taxonomien 6.9 und 6.10 nur bei Körperschaften. Bürobedarf, Zeitschriften und Bücher
 * nennt die Taxonomie auch bei den „anderen ordentlichen“ Aufwendungen (label-guidance-de), dort melden sie Einzelunternehmen und
 * Personengesellschaften.
 */
export const ohneVerwaltungsaufwand = (position: string): string => (position === `${OC}.administration` ? `${OC}.otherOrdinary` : position);
