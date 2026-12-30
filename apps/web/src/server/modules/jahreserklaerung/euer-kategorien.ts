import { EUER_FIELDS } from "@haben/elster";
import { EUER_CATEGORY_FIELDS } from "./euer-feldzuordnung.ts";

/** Zeile der Anlage EÜR je Ausgabenkategorie in Worten; was keine Betriebsausgabe ist, fehlt */
export function euerZeilenDerKategorien(): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(EUER_CATEGORY_FIELDS).map(([kategorie, feld]) => [kategorie, EUER_FIELDS[feld].label])),
    // Der abziehbare und der übrige Teil stehen in zwei Spalten derselben Zeile
    bewirtung: "Bewirtungsaufwendungen (70 % abziehbar, 30 % nicht)",
    geschenkeNichtAbziehbar: EUER_FIELDS.geschenkeNichtAbziehbar.label,
    barzahlungNichtAbziehbar: EUER_FIELDS.gewerbesteuerNichtAbziehbar.label,
    anlage: EUER_FIELDS.afaBeweglich.label,
    einfuhrumsatzsteuer: EUER_FIELDS.vorsteuer.label,
  };
}
