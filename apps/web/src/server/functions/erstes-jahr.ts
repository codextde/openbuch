import { kalenderjahr, wirtschaftsjahrZu } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { beginnDerBuecher } from "../modules/buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";

/**
 * Das Vorjahr, dessen Meldung jetzt ansteht. Dieses Jahr nur, wenn es davor nichts zu erklären gibt: Gründung und Bücher
 * beginnen erst darin, und keine erste Jahreserklärung nennt ein früheres. Ein Gründungsjahr ohne Buchung zählt mit
 */
async function anstehendesJahr(jahrZu: (datum: string) => number): Promise<number> {
  const jahr = jahrZu(today());
  const [{ foundedOn, ersteJahreserklaerung }, { date }] = await Promise.all([loadCompany(), beginnDerBuecher()]);
  const beginn = [foundedOn, date].filter((tag) => tag !== null).map(jahrZu);
  return beginn.length > 0 && Math.min(...beginn, ersteJahreserklaerung ?? jahr) >= jahr ? jahr : jahr - 1;
}

/** Kalenderjahr, das /jahreserklaerung ohne Jahr öffnet */
export const getErklaerungsjahr = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => anstehendesJahr(kalenderjahr));

/** Wirtschaftsjahr, das /abschluss ohne Jahr öffnet */
export const getAbschlussjahr = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const einstellung = wirtschaftsjahrEinstellung(await loadCompany());
    return anstehendesJahr((datum) => wirtschaftsjahrZu(datum, einstellung).jahr);
  });
