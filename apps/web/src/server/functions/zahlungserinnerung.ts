import { inCents, MAHNUNGEN_JE_MAIL } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { mahnBankstand } from "../modules/bank/index.ts";
import { loadMailSettings } from "../modules/mail/index.ts";
import { gibErinnerungenFrei, zahlungserinnerungen } from "../modules/rechnungen/index.ts";
import { today } from "../today.ts";

/* Vorbereitete Mahnungen (#4064), nur für den Inhaber; der Browser schickt die Auswahl in kleinen Paketen */

/** Vorbereitete, angehaltene und nicht gesendete Erinnerungen für die Seite zur Freigabe */
export const getErinnerungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [listen, mail] = await Promise.all([zahlungserinnerungen(today(), mahnBankstand), loadMailSettings()]);
    return { ...listen, mailBereit: mail !== null };
  });

/** Wie viele warten, nicht hinausgingen und angehalten sind, für „Zu erledigen“ und das Mahnwesen */
export const getErinnerungenAnzahl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { bereit, nichtGesendet, angehalten } = await zahlungserinnerungen(today(), mahnBankstand);
    return {
      // Was von selbst hinausgeht, wartet auf niemanden
      bereit: bereit.filter((e) => !e.automatisch).length,
      nichtGesendet: nichtGesendet.length,
      angehalten: angehalten.length,
      mahnungen: [...bereit, ...nichtGesendet, ...angehalten].some((e) => e.level > 1),
    };
  });

/** Erstellt und sendet die gewählten; was sich seit dem Öffnen der Seite geändert hat, geht nicht hinaus */
export const runErinnerungen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      auswahl: z
        .array(
          z.object({
            id: z.uuid(),
            open: inCents(z.number().int().positive()),
            empfaenger: z.string().max(1000),
            level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
            total: inCents(z.number().int().positive()),
          }),
        )
        .min(1)
        // Was in eine E-Mail gehört, kommt in einem Aufruf
        .max(MAHNUNGEN_JE_MAIL),
    }),
  )
  .handler(({ data, context }) => gibErinnerungenFrei(context.user.id, data.auswahl, today(), mahnBankstand));
