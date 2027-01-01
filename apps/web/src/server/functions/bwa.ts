import { FORM01_ZEILEN, FORM43_ZEILEN } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bwaAnsichtSuche, bwaAnsichtWahl } from "../../lib/bwa-ansichten.ts";
import { berichtsZeit } from "../../openbuch/auswertungen/berichtszeit.ts";
import { berichtsTag, bwaAnsicht, bwaBericht, bwaForm01Details, bwaWarum, bwaZeileDetails } from "../modules/auswertungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";
import { readMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { zeitraumSchema } from "./schemas.ts";

/** BWA für die Seite „Auswertungen › BWA“ */
export const getBwa = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ zeitraum: zeitraumSchema, vergleich: z.enum(["vorjahr", "vorperiode", "keiner"]) }))
  .handler(({ data }) => bwaBericht(data.zeitraum, data.vergleich));

/** Was in einer Zeile der BWA steht, bis zur Rechnung bzw. zum Beleg */
export const getBwaZeile = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ zeitraum: zeitraumSchema, zeile: z.enum(FORM43_ZEILEN) }))
  .handler(({ data }) => bwaZeileDetails(data.zeitraum, data.zeile));

/** Warum eine Zeile der BWA vom Vergleich abweicht, nach Kontakt */
export const getBwaWarum = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ zeitraum: zeitraumSchema, vergleich: z.enum(["vorjahr", "vorperiode"]), zeile: z.enum(FORM43_ZEILEN) }))
  .handler(({ data }) => bwaWarum(data.zeitraum, data.vergleich, data.zeile));

/** Die Konten einer Zeile der Kurzfristigen Erfolgsrechnung (Form 01, GmbH und UG) im Zeitraum, dazu die Anlagen darin (#1635) */
export const getBwaKonten = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ zeitraum: zeitraumSchema, zeile: z.enum(FORM01_ZEILEN) }))
  .handler(({ data }) => bwaForm01Details(data.zeitraum, data.zeile));

/** Weitere Ansichten der BWA: Anteile, Jahresübersicht, Rückschau, Plan und Ist, Leistung und Zahlung */
export const getBwaAnsicht = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(bwaAnsichtSuche)
  .handler(async ({ data }) => {
    const company = await loadCompany();
    const wahl = bwaAnsichtWahl(data, wirtschaftsjahrEinstellung(company), berichtsZeit({ berichtsTag: await berichtsTag(company, today()) }));
    return { wahl, bericht: await bwaAnsicht(wahl) };
  });
