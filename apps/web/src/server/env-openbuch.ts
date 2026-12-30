import { z } from "zod";

/* Umgebungsvariablen, die OpenBuch zu denen von Haben (env.ts) dazugibt. */

/** Andere Adresse für einen nachgebauten Dienst in Tests */
const testAdresse = z.string().url().optional().meta({ intern: true });

export const OPENBUCH_VARIABLEN = {
  /** Nur Tests: erlaubt die nachgebaute Bank unter http://127.0.0.1 */
  FINTS_LOKALE_TESTBANK: z
    .enum(["true", "false"])
    .default("false")
    .transform((wert) => wert === "true")
    .meta({ intern: true }),
  MOLLIE_API_URL: testAdresse,
  SHOP_API_URL: testAdresse,
  AMAZON_BUSINESS_API_URL: testAdresse,
  OPENBUCH_BELEGORDNER: z.string().startsWith("/", "ein absoluter Pfad im Container, etwa /belegordner").optional().meta({
    ebene: "instanz",
    description: "Ordner im Container, unter dem OpenBuch überwachte Belegordner anbietet. Ohne Angabe gibt es nur WebDAV.",
  }),
};
