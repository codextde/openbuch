import { tabspeicher } from "../openbuch/speicher.ts";

/*
 * Rückweg vom Zahlungsdienstleister. Er bekommt nur die feste Adresse /k/zurueck: Der Link des Kunden ist ein Geheimnis und gehört
 * nicht in fremde Protokolle. Zu welcher Rechnung es zurückgeht, merkt sich der Tab.
 */

const MERKER = "openbuch-portal-rueckweg";
/** Mit mehreren Firmen steht deren Anfang davor */
const PFAD = /^(?:\/f\/[a-z0-9-]{1,40})?\/k\/[pc][A-Za-z0-9_-]{43}$/;

export const rueckwegMerken = () => tabspeicher.merke(MERKER, location.pathname);

/** Die Seite, von der aus der Kunde bezahlt hat; null in einem anderen Tab oder Browser */
export function rueckweg(): string | null {
  const pfad = tabspeicher.lies(MERKER);
  return pfad && PFAD.test(pfad) ? pfad : null;
}
