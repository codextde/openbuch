import { LESARTEN } from "@haben/import";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { abrufen, bestaetigeRichtung, ladeVerbindung, ZahlungsdienstleisterError } from "../modules/zahlungsdienstleister/index.ts";

/** Firmenkarten: die Richtung der Beträge bestätigen und gleich abrufen */
export const bestaetigeKartenRichtungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), lesart: z.enum(LESARTEN) }))
  .handler(async ({ data, context }) => {
    const verbindung = await ladeVerbindung(data.id);
    if (!verbindung) throw new ZahlungsdienstleisterError("Die Verbindung gibt es nicht mehr.");
    await bestaetigeRichtung(context.user.id, verbindung.row.provider, verbindung.row.accountId, data.lesart);
    return abrufen(context.user.id, data.id);
  });
