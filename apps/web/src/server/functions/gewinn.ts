import { createServerFn } from "@tanstack/react-start";
import { gewinnSuche, gewinnWahl } from "../../lib/gewinn-auswahl.ts";
import { readMiddleware } from "../middleware.ts";
import { gewinnDetails, gewinnrechnung } from "../modules/auswertungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";

/** EÜR bzw. GuV mit Vorjahr, dazu was in der aufgeklappten Zeile steht */
export const getGewinnrechnung = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(gewinnSuche)
  .handler(async ({ data }) => {
    const wahl = gewinnWahl(data, wirtschaftsjahrEinstellung(await loadCompany()));
    const bericht = await gewinnrechnung(wahl.zeitraum);
    const offen = bericht.zeilen.find((z) => z.key === data.position && z.art === "zeile") ?? null;
    return { wahl, bericht, offen, details: offen && (await gewinnDetails(wahl.zeitraum, offen.key)) };
  });
