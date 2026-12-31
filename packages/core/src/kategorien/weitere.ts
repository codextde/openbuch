import type { Kategoriesteckbrief } from "../kontenplan.ts";

/**
 * Ausgabenkategorien für häufige Fälle, die sonst ein eigenes Konto brauchten: Räume, Material, Reisen, Mitarbeiter. Teil von
 * EXPENSE_CATEGORIES (kontenplan.ts); Konten und Bezeichnungen nach dem DATEV-Kontenrahmen 2026 (Art.-Nr. 11174 und 11175).
 */
export const WEITERE_KATEGORIEN = {
  // Raumkosten nach dem DATEV-Kontenrahmen 2026: „Miet- und Pachtnebenkosten, die gewerbesteuerlich nicht hinzuzurechnen
  // sind“, „Heizung“, „Gas, Strom, Wasser“, „Reinigung“, „Instandhaltung betrieblicher Räume“ und „Sonstige Raumkosten“
  raumnebenkosten: { label: "Nebenkosten der Geschäftsräume", SKR03: "4228", SKR04: "6318", nicht: [] },
  heizung: { label: "Heizung", SKR03: "4230", SKR04: "6320", nicht: [] },
  stromGasWasser: { label: "Strom, Gas und Wasser", SKR03: "4240", SKR04: "6325", nicht: [] },
  reinigung: { label: "Reinigung", SKR03: "4250", SKR04: "6330", nicht: [] },
  raumReparatur: { label: "Instandhaltung der Geschäftsräume", SKR03: "4260", SKR04: "6335", nicht: [] },
  raumSonstige: { label: "Sonstige Raumkosten", SKR03: "4280", SKR04: "6345", nicht: [] },
  werkzeuge: { label: "Werkzeuge und Kleingeräte", SKR03: "4985", SKR04: "6845", nicht: [] },
  // DATEV „Reisekosten Unternehmer“ ohne Zusatz: 4676/6680 „Übernachtungsaufwand und Reisenebenkosten“ gehört der Übernachtung,
  // 4672/6672 ist der nicht abziehbare Anteil
  reisenebenkosten: { label: "Reisekosten: Nebenkosten (Parken, Maut, Gepäck)", SKR03: "4670", SKR04: "6670", nicht: [] },
  // DATEV „Reisekosten Unternehmer (nicht abziehbarer Anteil)“: eigenes Frühstück und Essen, für das die Pauschale steht (openbuch/fruehstueck.ts).
  // Abziehbar bleibt die Vorsteuer: § 15 Abs. 1a UStG nennt § 4 Abs. 5 Satz 1 Nr. 5 EStG nicht
  eigeneVerpflegung: {
    label: "Reisekosten: Eigene Verpflegung (nicht abziehbar)",
    SKR03: "4672",
    SKR04: "6672",
    nicht: ["aufwand", "direkt", "eigenesKonto", "dauerbeleg"],
  },
  // DATEV „Reisekosten Arbeitnehmer“, dasselbe Konto wie in der Lohnbuchung (lohnbuero/arten.ts); in der EÜR deshalb Personal
  reiseMitarbeiter: { label: "Reisekosten: Mitarbeiter", SKR03: "4660", SKR04: "6650", nicht: ["eigenesKonto"] },
  // DATEV „Verkaufsprovisionen“, Kosten der Warenabgabe
  provisionen: { label: "Provisionen und Verkaufsgebühren", SKR03: "4760", SKR04: "6770", nicht: [] },
  // DATEV „Aufmerksamkeiten“ (R 19.6 LStR): Essen nur mit Arbeitnehmern ist keine Bewirtung nach § 4 Abs. 5 Satz 1 Nr. 2 EStG
  // und voll abziehbar (R 4.10 Abs. 7 EStR)
  aufmerksamkeiten: { label: "Bewirtung und Aufmerksamkeiten für Mitarbeiter", SKR03: "4653", SKR04: "6643", nicht: [] },
  // DATEV „Einkauf Roh-, Hilfs- und Betriebsstoffe“: was verarbeitet oder für Aufträge verbraucht wird
  rohstoffe: { gegenstand: true, label: "Rohstoffe und Material", SKR03: "3000", SKR04: "5100", nicht: ["eigenesKonto"] },
  // DATEV „Mietleasingaufwendungen für Elektrofahrzeuge und Fahrräder“: Hinzurechnung zur Hälfte (§ 8 Nr. 1 Buchst. d Satz 2 GewStG).
  // Fahrräder sind keine Kraftfahrzeuge und stehen in der EÜR unter Kz 222, nicht bei den Fahrzeugkosten; deshalb das nächste Konto des Bereichs
  elektroLeasing: { label: "Kfz: Leasing Elektroauto", SKR03: "4575", SKR04: "6565", nicht: ["eigenesKonto"] },
  fahrradLeasing: { label: "Leasing Fahrrad und E-Bike", SKR03: "4576", SKR04: "6566", nicht: ["eigenesKonto"] },
  // DATEV „Freiwillige Sozialleistungen“: Leistungen neben dem Lohn, etwa der Gutschein nach § 8 Abs. 2 Satz 11 EStG
  personalFreiwillig: { label: "Freiwillige Leistungen an Mitarbeiter", SKR03: "4946", SKR04: "6822", nicht: [] },
} as const satisfies Record<string, Kategoriesteckbrief>;

/** Kategorien, die nur der Belegeditor anbietet, je nach Rechtsform (BELEGKATEGORIEN) */
export const NUR_IM_EDITOR: readonly string[] = ["privatentnahme", "geleisteteAnzahlung", "eigeneVerpflegung"];
