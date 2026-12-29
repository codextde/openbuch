/* Öffentliche Schnittstelle der Erweiterungen von OpenBuch am Bankabgleich; index.ts gibt sie weiter */
export { mitPostenauswahl, type Postentreffer, suchePosten } from "./posten-suche.ts";
export { MEHRFACH_HOECHSTENS, mehrfachSchema, ordneMehrereZu } from "./mehrfach-zuordnung.ts";
export { kategorisiereUmsaetze, privatSammel, type Sammelergebnis, sammelKategorieSchema, sammelPrivatSchema } from "./sammelaktionen.ts";
