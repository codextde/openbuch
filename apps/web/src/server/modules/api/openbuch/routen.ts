import type { ApiRoute } from "../routes.ts";
import { ANGEBOT_ROUTES } from "./angebote.ts";
import { BELEG_ROUTES } from "./belege.ts";
import { DOKUMENT_ROUTES } from "./dokumente.ts";
import { ELSTER_ROUTES } from "./elster.ts";
import { KONTAKT_DETAIL_ROUTES } from "./kontakte.ts";
import { KONTAKT_UNTERLAGEN_ROUTES } from "./kontakt-unterlagen.ts";
import { LIEFERSCHEIN_ROUTES } from "./lieferscheine.ts";
import { STAMMDATEN_ROUTES } from "./nachschlagen.ts";
import { FREIE_KORREKTUR_ROUTES } from "./freie-korrektur.ts";
import { RECHNUNG_ROUTES } from "./rechnungen.ts";

/** Endpunkte von OpenBuch; die von Haben stehen in ../routes.ts */
export const OPENBUCH_ROUTES: ApiRoute[] = [
  ...DOKUMENT_ROUTES,
  ...STAMMDATEN_ROUTES,
  ...ELSTER_ROUTES,
  ...KONTAKT_DETAIL_ROUTES,
  ...KONTAKT_UNTERLAGEN_ROUTES,
  ...ANGEBOT_ROUTES,
  ...LIEFERSCHEIN_ROUTES,
  ...RECHNUNG_ROUTES,
  ...FREIE_KORREKTUR_ROUTES,
  ...BELEG_ROUTES,
];
