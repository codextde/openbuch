import { feld, pflicht } from "./abschnitte.ts";
import type { Abschnitt } from "./typen.ts";

export interface Betriebsdaten {
  betriebsnummer: string;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  unternehmensnummer: string;
  ansprechpartner: string;
  telefon: string;
  email: string;
}

export const BETRIEBSDATEN_GEGENSTAND = "betriebsdaten";

/** Angaben des Betriebs bei der Bundesagentur für Arbeit; Änderungen sind unverzüglich zu melden (§ 18i Abs. 4 SGB IV) */
export const betriebsdatenAbschnitte = (b: Betriebsdaten): Abschnitt[] => {
  const einstellung = "fehlt unter Einstellungen › Lohn";
  const firma = "fehlt in den Firmendaten";
  return [
    {
      titel: "Betrieb",
      felder: [
        pflicht("Betriebsnummer", b.betriebsnummer, einstellung),
        pflicht("Name mit Rechtsform", b.name, firma),
        pflicht("Straße und Hausnummer", b.strasse, firma),
        pflicht("Postleitzahl", b.plz, firma),
        pflicht("Ort", b.ort, firma),
        pflicht("Unternehmensnummer", b.unternehmensnummer, einstellung),
      ],
    },
    {
      titel: "Ansprechpartner",
      felder: [pflicht("Name", b.ansprechpartner, einstellung), pflicht("Telefon", b.telefon, einstellung), feld("E-Mail", b.email)],
    },
  ];
};
