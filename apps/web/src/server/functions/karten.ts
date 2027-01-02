import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  abrufen,
  entscheideBuchungen,
  ladeVerbindung,
  laufendenAbwarten,
  trageFehlendesEin,
  ZahlungsdienstleisterError,
} from "../modules/zahlungsdienstleister/index.ts";

/* Firmenkarten: Entscheidungen zu Buchungen. Nach jeder ruft OpenBuch gleich ab; der Abruf prüft sie am Guthaben und bringt sie ins Konto */

async function dannAbrufen(userId: string, id: string, schreibe: (quelle: { anbieter: string; konto: string }, kontoId: string | null) => Promise<void>) {
  const verbindung = await ladeVerbindung(id);
  if (!verbindung) throw new ZahlungsdienstleisterError("Die Verbindung gibt es nicht mehr.");
  // Ein Abruf, der noch läuft, kennt die Entscheidung nicht
  await laufendenAbwarten(id);
  await schreibe({ anbieter: verbindung.row.provider, konto: verbindung.row.accountId }, verbindung.row.bankAccountId);
  return abrufen(userId, id);
}

const cent = z.number().int().refine(Number.isSafeInteger, "Betrag ungültig");

/** Betrag im Konto je Buchung, 0 für nicht übernehmen; auch, um eine frühere Entscheidung zu ändern */
export const entscheideKartenBuchungenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      entscheidungen: z
        .array(z.strictObject({ id: z.string().min(1).max(300), betrag: cent }))
        .min(1)
        .max(10_000),
    }),
  )
  .handler(({ data, context: { user } }) => dannAbrufen(user.id, data.id, (quelle) => entscheideBuchungen(user.id, quelle, data.entscheidungen)));

/** Ein Betrag, den kein Anbieter nennt, um den das Konto aber vom Guthaben abweicht */
export const trageKartenBetragEinFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      umsatz: z.strictObject({
        ...{ id: z.uuid(), tag: z.iso.date("Datum ungültig"), betrag: cent.refine((b) => b !== 0, "Der Betrag fehlt.") },
        text: z.string().trim().min(1, "Was war es? Das steht dann am Umsatz.").max(200),
      }),
    }),
  )
  .handler(({ data, context: { user } }) => dannAbrufen(user.id, data.id, (quelle, kontoId) => trageFehlendesEin(user.id, quelle, kontoId, data.umsatz)));
