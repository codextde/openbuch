import type { ExpenseCategory } from "@haben/core";

/**
 * Gruppen der Ausgabenkategorien in der Auswahl (#1253), nur zur Anzeige und Suche: Werte, Konten und Buchung bleiben je Kategorie.
 * Die Gruppen lehnen sich an die Kontengruppen des Kontenrahmens an (Personal 41xx, Raumkosten 42xx, Versicherungen und
 * Beiträge 43xx, Fahrzeugkosten 45xx bzw. 65xx, Reisekosten 467x, Wareneingang 3xxx). KategorieGruppen.test.ts hält fest,
 * dass jede Kategorie in genau einer Gruppe steht.
 */
export const KATEGORIE_GRUPPEN: { label: string; kategorien: readonly ExpenseCategory[] }[] = [
  { label: "Büro und IT", kategorien: ["buero", "porto", "telefon", "internet", "software", "edv", "hardware", "betriebsbedarf", "werkzeuge"] },
  {
    label: "Räume und Ausstattung",
    kategorien: [
      "miete",
      "raumnebenkosten",
      "stromGasWasser",
      "heizung",
      "reinigung",
      "raumReparatur",
      "raumSonstige",
      "arbeitszimmer",
      "geraeteMiete",
      "geraeteLeasing",
      "reparatur",
    ],
  },
  { label: "Reisen", kategorien: ["fahrtkosten", "uebernachtung", "reisenebenkosten", "eigeneVerpflegung", "reiseMitarbeiter"] },
  {
    label: "Fahrzeug",
    kategorien: ["kfzBetrieb", "kfzReparatur", "kfzVersicherung", "kfzSteuer", "kfzLeasing", "elektroLeasing", "fahrradLeasing", "kfzSonstige"],
  },
  { label: "Werbung und Bewirtung", kategorien: ["werbung", "provisionen", "bewirtung", "geschenke", "geschenkeNichtAbziehbar"] },
  { label: "Beratung und Weiterbildung", kategorien: ["beratung", "buchfuehrung", "fortbildung", "literatur"] },
  { label: "Versicherungen und Beiträge", kategorien: ["versicherung", "beitraege"] },
  { label: "Personal", kategorien: ["loehneDirekt", "aufmerksamkeiten", "personalFreiwillig", "berufsgenossenschaft", "versorgungskassen"] },
  {
    label: "Waren und Fremdleistungen",
    kategorien: ["wareneinkauf", "rohstoffe", "bezugsnebenkosten", "zoelle", "fremdleistung", "verpackung", "ausgangsfrachten"],
  },
  { label: "Sonstiges", kategorien: ["geldverkehr", "entsorgung", "sonstiges"] },
  { label: "Anlagegut, Anzahlung und Zoll", kategorien: ["anlage", "geleisteteAnzahlung", "einfuhrumsatzsteuer"] },
  // Nur in einer Aufteilung wählbar: die Entnahme entsteht beim Abspalten eines Privatanteils (#1975)
  { label: "Privat", kategorien: ["privatentnahme"] },
];

/** Gruppe je Kategorie (#1253); was in keiner Gruppe steht, kommt unter „Weitere“ ans Ende, nichts fällt weg */
export const gruppeVon = (value: string): string => KATEGORIE_GRUPPEN.find((g) => (g.kategorien as readonly string[]).includes(value))?.label ?? "Weitere";

/** Platz einer Kategorie in der Auswahl: erst die Gruppen, innerhalb einer Gruppe in ihrer Reihenfolge; Unbekanntes ans Ende */
export const kategorieRang = (value: string): number => {
  const rang = KATEGORIE_GRUPPEN.flatMap((g) => g.kategorien as readonly string[]).indexOf(value);
  return rang < 0 ? Number.MAX_SAFE_INTEGER : rang;
};

/** Hinweis unter der Auswahl, solange nichts gewählt ist: wohin Alltägliches gehört (Kategorien „Hosting und IT-Dienste“, „Reisekosten: Fahrten“, „Kfz: Laden, Tanken, Wartung“) */
export const KATEGORIE_BEISPIEL = "Z. B. Hosting oder Software unter „Büro und IT“, Zugfahrten unter „Reisen“, Tanken unter „Fahrzeug“.";
