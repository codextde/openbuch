import type { Cents } from "../money.ts";

/** Kurzarbeit in einer Abrechnung, wie sie in der Abrechnungsliste steht; Stunden in Hundertsteln */
export interface KurzarbeitErgebnis {
  soll: Cents;
  ist: Cents;
  /** Rechnerische Leistungssätze zu Soll und Ist */
  satzSoll: Cents;
  satzIst: Cents;
  leistungssatz: 1 | 2;
  ohneSteuer?: true;
  /** Lohn, den die Kurzarbeit kostet: vom gezahlten ohne Mehrarbeit bis zum Soll */
  fehlt: Cents;
  sollStunden: number;
  ausfall: number;
  krank: number;
  /** Stunden an Feiertagen, für die der Betrieb nur so viel wie das Kurzarbeitergeld zahlt; fehlt ohne */
  feiertag?: number;
  jeStunde: Cents;
  kug: Cents;
  /** Krankengeld in Höhe des Kurzarbeitergeldes; die Krankenkasse erstattet es */
  krankengeld: Cents;
}

/**
 * Entgelt, das bei Kurzarbeit nur für die Beiträge zur Kranken-, Pflege- und Rentenversicherung gilt, und die Beiträge daraus. Beides
 * steckt schon in der Bemessung und in den Anteilen des Arbeitgebers; die Arbeitslosenversicherung und die Umlagen rechnen ohne.
 */
export interface FiktivesEntgelt {
  kv: Cents;
  pv: Cents;
  rv: Cents;
  beitraege: { kv: Cents; kvZusatz: Cents; pv: Cents; rv: Cents };
  /** Privat versichert: Teil des Zuschusses, der daraus kommt */
  zuschuss?: { kv: Cents; pv: Cents };
}
