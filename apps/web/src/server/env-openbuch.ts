import { z } from "zod";

/** Nur für Tests gegen nachgebaute Dienste (env.ts): Adressen der Schnittstellen, die OpenBuch dazu abruft, und die Bank unter http://127.0.0.1 */
const testEinstellungen = <A, S>(adresse: A, schalter: S) => ({
  MOLLIE_API_URL: adresse,
  SUMUP_API_URL: adresse,
  GOCARDLESS_API_URL: adresse,
  QONTO_API_URL: adresse,
  MAILPOSTFACH_URL: adresse,
  SHOP_API_URL: adresse,
  AMAZON_BUSINESS_API_URL: adresse,
  FINTS_LOKALE_TESTBANK: schalter,
});

/** Was OpenBuch zu den Variablen von Haben (env.ts) dazugibt */
export const openbuchEinstellungen = <A, S>(adresse: A, schalter: S) => ({
  ...testEinstellungen(adresse, schalter),
  OPENBUCH_BELEGORDNER: z.string().startsWith("/", "ein absoluter Pfad im Container, etwa /belegordner").optional().meta({
    ebene: "instanz",
    description: "Ordner im Container, unter dem OpenBuch überwachte Belegordner anbietet. Ohne Angabe gibt es nur WebDAV.",
  }),
});
