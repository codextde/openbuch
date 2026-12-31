import { kalenderjahr, wirtschaftsjahrZu } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { readMiddleware } from "../middleware.ts";
import { beginnDerBuecher } from "../modules/buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";

/** Das Vorjahr, dessen Meldung jetzt ansteht; beginnen die Bücher erst in diesem Jahr, dieses: Das Vorjahr wäre leer */
async function anstehendesJahr(jahrZu: (datum: string) => number): Promise<number> {
  const jahr = jahrZu(today());
  const { date } = await beginnDerBuecher();
  return date !== null && jahrZu(date) === jahr ? jahr : jahr - 1;
}

/** Kalenderjahr, das /jahreserklaerung ohne Jahr öffnet */
export const getErklaerungsjahr = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => anstehendesJahr(kalenderjahr));

/** Wirtschaftsjahr, das /abschluss ohne Jahr öffnet */
export const getAbschlussjahr = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(async () => {
    const einstellung = wirtschaftsjahrEinstellung(await loadCompany());
    const { gruendung } = einstellung;
    // Eine Buchung vor der Gründung gehört zum ersten Wirtschaftsjahr
    return anstehendesJahr((datum) => wirtschaftsjahrZu(gruendung && gruendung > datum ? gruendung : datum, einstellung).jahr);
  });
