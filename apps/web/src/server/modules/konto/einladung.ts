import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { openbuchEinladungen } from "../../db/openbuch/rechte.ts";
import { createInvitation, invitationInputSchema } from "../zugang/index.ts";
import { adresseSchema } from "./adressen.ts";
import { schicke, seite } from "./post.ts";

/*
 * Einladung mit Link zum Kopieren und auf Wunsch gleich per E-Mail. Haben bewahrt nur den Hash des Links; noch einmal senden,
 * Bezeichnung oder Rechte ändern heißt deshalb: neuer Link, der alte gilt nicht mehr.
 */

export const einladungSchema = invitationInputSchema.extend({
  /** Leer: nur der Link zum Kopieren */
  email: z.union([z.literal(""), adresseSchema]).default(""),
  nachricht: z.string().trim().max(2000, "Die Nachricht darf höchstens 2000 Zeichen lang sein.").default(""),
  ersetzt: z.uuid().optional(),
});

const gueltigBis = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short" });

export async function ladeEin(
  actor: string,
  { email, nachricht, ersetzt, ...einladung }: z.output<typeof einladungSchema>,
  unterlagen?: { employeeId: string; bis: string | null },
): Promise<{ url: string; expiresAt: Date; gesendetAn: string | null; fehler: string | null }> {
  const { id, token, expiresAt } = await createInvitation(actor, einladung, new Date(), ersetzt, unterlagen);
  const url = seite(`/einladung/${token}`);
  if (!email) return { url, expiresAt, gesendetAn: null, fehler: null };
  const { ok, error } = await schicke(
    email,
    "Einladung zu OpenBuch",
    [...nachricht.split(/\n{2,}/).filter(Boolean), url, `Der Link gilt einmal und bis ${gueltigBis.format(expiresAt)} Uhr.`],
    actor,
  );
  await withActor(actor, (tx) =>
    tx
      .insert(openbuchEinladungen)
      .values({ id, rechte: einladung.rechte, email, versandtAt: ok ? sql`now()` : null })
      .onConflictDoUpdate({ target: openbuchEinladungen.id, set: { email, versandtAt: ok ? sql`now()` : null } }),
  );
  return { url, expiresAt, gesendetAn: ok ? email : null, fehler: ok ? null : (error ?? "Die E-Mail konnte nicht gesendet werden.") };
}
