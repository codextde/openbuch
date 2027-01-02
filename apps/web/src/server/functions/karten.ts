import { LESARTEN } from "@haben/import";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  abrufen,
  type AntwortErgebnis,
  beantworteBuchungen,
  bestaetigeRichtung,
  ladeVerbindung,
  laufendenAbwarten,
  ZahlungsdienstleisterError,
} from "../modules/zahlungsdienstleister/index.ts";

/* Firmenkarten: Antworten zur Richtung der Beträge. Nach jeder ruft OpenBuch gleich ab, damit das Wartende ins Konto kommt */

async function antworte(userId: string, id: string, antwort: (anbieter: string, konto: string) => Promise<AntwortErgebnis>) {
  const verbindung = await ladeVerbindung(id);
  if (!verbindung) throw new ZahlungsdienstleisterError("Die Verbindung gibt es nicht mehr.");
  const ergebnis = await antwort(verbindung.row.provider, verbindung.row.accountId);
  if (ergebnis.hindernisse.length > 0) return { ...ergebnis, abruf: null };
  // Ein Abruf, der noch lief, kannte die Antwort nicht
  await laufendenAbwarten(id);
  return { ...ergebnis, abruf: await abrufen(userId, id) };
}

/** Bestätigt oder ändert, wie alle Beträge zu lesen sind */
export const bestaetigeKartenRichtungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), lesart: z.enum(LESARTEN) }))
  .handler(({ data, context: { user } }) => antworte(user.id, data.id, (anbieter, konto) => bestaetigeRichtung(user.id, anbieter, konto, data.lesart)));

const richtung = z.union([z.literal(1), z.literal(-1), z.literal(0)]);

/** Richtung für eine Art oder für einzelne Buchungen; auch, um eine frühere Antwort zu ändern */
export const beantworteKartenBuchungenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      antwort: z.union([
        z.strictObject({ art: z.string().min(1).max(300), richtung }),
        z.strictObject({ ids: z.array(z.string().min(1).max(300)).min(1).max(5000), richtung }),
      ]),
    }),
  )
  .handler(({ data, context: { user } }) => antworte(user.id, data.id, (anbieter, konto) => beantworteBuchungen(user.id, anbieter, konto, data.antwort)));
