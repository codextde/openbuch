import { createServerFn } from "@tanstack/react-start";
import { gewinnSuche, gewinnWahl } from "../../lib/gewinn-auswahl.ts";
import { berichtsZeit } from "../../openbuch/auswertungen/berichtszeit.ts";
import { readMiddleware } from "../middleware.ts";
import { berichtsTag, gewinnrechnung, gewinnZeile } from "../modules/auswertungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";

/** EÜR bzw. GuV mit Vorjahr, dazu was in der aufgeklappten Zeile steht */
export const getGewinnrechnung = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(gewinnSuche)
  .handler(async ({ data }) => {
    const company = await loadCompany();
    const wahl = gewinnWahl(data, wirtschaftsjahrEinstellung(company), berichtsZeit({ berichtsTag: await berichtsTag(company, today()) }));
    const bericht = await gewinnrechnung(wahl.zeitraum);
    const offen = bericht.zeilen.find((z) => z.key === data.position && z.art === "zeile") ?? null;
    return { wahl, bericht, offen, gezeigt: offen && (await gewinnZeile(bericht, offen)) };
  });
