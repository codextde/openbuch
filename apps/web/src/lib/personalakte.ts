import { z } from "zod";

/* Filter der Personalakte in der Adresse, für die Seite und das ZIP */

const text = z.coerce.string().trim().max(200).optional().catch(undefined);

export const akteFilter = z.object({
  person: z.uuid().optional().catch(undefined),
  /** Dokumentart oder Kategorie */
  art: text,
  /** JJJJ oder JJJJ-MM */
  zeit: z.coerce
    .string()
    .regex(/^\d{4}(-\d{2})?$/)
    .optional()
    .catch(undefined),
  suche: text,
  papierkorb: z
    .literal([true, "true"])
    .transform(() => true as const)
    .optional()
    .catch(undefined),
});

/** Mehr Schlüssel passen nicht sicher in eine Adresse */
export const HOECHSTENS_GEWAEHLT = 150;
export const akteAdresse = akteFilter.extend({ auswahl: z.string().max(10_000).optional() });
