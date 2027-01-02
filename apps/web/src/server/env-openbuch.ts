import { z } from "zod";

/** Nur für Tests gegen nachgebaute Dienste (env.ts): Adressen der Schnittstellen, die OpenBuch dazu abruft, und die Bank unter http://127.0.0.1 */
const testEinstellungen = <A, S>(adresse: A, schalter: S) => ({
  MOLLIE_API_URL: adresse,
  SUMUP_API_URL: adresse,
  GOCARDLESS_API_URL: adresse,
  KLARNA_API_URL: adresse,
  PLEO_API_URL: adresse,
  PLIANT_API_URL: adresse,
  PLIANT_TOKEN_URL: adresse,
  QONTO_API_URL: adresse,
  MAILPOSTFACH_URL: adresse,
  BELEGORDNER_CLOUD_URL: adresse,
  DATEV_API_URL: adresse,
  SHOP_API_URL: adresse,
  AMAZON_BUSINESS_API_URL: adresse,
  FINTS_LOKALE_TESTBANK: schalter,
});

/** Was OpenBuch zu den Variablen von Haben (env.ts) dazugibt */
export const openbuchEinstellungen = <A, S>(testAdresse: A, testSchalter: S) => ({
  ...testEinstellungen(testAdresse, testSchalter),
  /** Der wahlweise Dienst in deploy/texterkennung */
  TEXTERKENNUNG_URL: z
    .url({ protocol: /^https?$/ })
    .optional()
    .meta({ ebene: "instanz", description: "Adresse des eigenen Dienstes für die Texterkennung in Scans und Fotos. Ohne Angabe bleibt sie aus." }),
  OPENBUCH_BELEGORDNER: z.string().startsWith("/", "ein absoluter Pfad im Container, etwa /belegordner").optional().meta({
    ebene: "instanz",
    description: "Ordner im Container, unter dem OpenBuch überwachte Belegordner anbietet. Ohne Angabe gibt es nur WebDAV und die Cloud.",
  }),
});
