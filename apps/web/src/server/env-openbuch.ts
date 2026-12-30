import { z } from "zod";

/* Umgebungsvariablen, die OpenBuch zu denen von Haben (env.ts) dazugibt. */

/** Andere Adresse für einen nachgebauten Dienst in Tests */
const testAdresse = z.string().url().optional().meta({ intern: true });

export const OPENBUCH_VARIABLEN = {
  MOLLIE_API_URL: testAdresse,
  SHOP_API_URL: testAdresse,
  AMAZON_BUSINESS_API_URL: testAdresse,
  OPENBUCH_BELEGORDNER: z
    .string()
    .startsWith("/", "ein absoluter Pfad im Container, etwa /belegordner")
    .optional()
    .meta({
      ebene: "instanz",
      description: "Ordner im Container, unter dem OpenBuch überwachte Belegordner anbietet. Ohne Angabe gibt es nur WebDAV.",
    }),
};
