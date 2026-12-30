import { type FintsClient, fintsKarten, fintsKonten } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { fintsZugaenge } from "../../db/openbuch/bankzugang.ts";
import { today as todayInGermany } from "../../today.ts";
import { normalizeIban } from "./accounts.ts";
import { BankError } from "./bank-error.ts";
import { zugangAnmelden } from "./fints.ts";
import { fintsGeheimnisVerschluesseln } from "./fints-geheim.ts";
import { kontoKennung } from "./fints-karte.ts";
import type { FintsSchritt } from "./fints-vorgang.ts";

/*
 * Eigener FinTS-Zugang einer Person zu den Konten einer Verbindung: Sie meldet sich mit ihrem Anmeldenamen und ihrer PIN an
 * statt mit denen der Person, die verbunden hat. Die PIN speichert OpenBuch dafür nie.
 */

export const eigenerZugangSchema = z.object({
  verbindungId: z.uuid(),
  benutzer: z.string().trim().min(1, "Der Anmeldename fehlt.").max(100),
  kundenId: z.string().trim().max(100).optional(),
  pin: z.string().min(1, "Die PIN fehlt.").max(100),
});

const siehtKonto = (client: FintsClient, uid: string) =>
  [...fintsKonten(client).abrufbar, ...fintsKarten(client)].some((k) => kontoKennung(k, normalizeIban) === uid);

/** Prüft den Zugang bei der Bank, fragt TAN und Verfahren ab und speichert ihn ohne PIN */
export async function eigenenZugangAnlegen(actor: string, input: z.input<typeof eigenerZugangSchema>, today = todayInGermany()): Promise<FintsSchritt> {
  const { verbindungId, benutzer, kundenId, pin } = eigenerZugangSchema.parse(input);
  const [c] = await db.select().from(schema.fintsConnections).where(eq(schema.fintsConnections.id, verbindungId));
  if (!c) throw new BankError("Verbindung nicht gefunden.");
  return zugangAnmelden(actor, { url: c.url, blz: c.bankCode, benutzer, kundenId: kundenId || null, pin }, today, async (client) => {
    const fehlen = c.accounts.filter((a) => !siehtKonto(client, a.uid));
    if (fehlen.length > 0) {
      const meldung = `Dieser Zugang darf bei der Bank nicht auf ${fehlen.map((a) => a.name).join(", ")} zugreifen. Lass dich dort bevollmächtigen oder verbinde ihn als eigene Bank.`;
      return { art: "fertig", ok: false, meldung, hinweise: [], neu: 0, verbindungId };
    }
    const werte = {
      login: benutzer,
      customerId: kundenId || null,
      ciphertext: fintsGeheimnisVerschluesseln({ pin: "", bankdaten: client.config.bankingInformation }),
      tanMethod: client.config.tanMethodId ?? null,
      tanMedium: client.config.tanMediaName ?? null,
    };
    await withActor(actor, (tx) =>
      tx
        .insert(fintsZugaenge)
        .values({ ...werte, connectionId: verbindungId, userId: actor })
        .onConflictDoUpdate({ target: [fintsZugaenge.connectionId, fintsZugaenge.userId], set: werte }),
    );
    return {
      art: "fertig",
      ok: true,
      meldung: `Dein Zugang zu ${c.bankName} ist eingerichtet. „Jetzt abrufen“ fragt ab jetzt nach deiner PIN.`,
      hinweise: [],
      neu: 0,
      verbindungId,
    };
  });
}

export async function eigenenZugangLoeschen(actor: string, verbindungId: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(fintsZugaenge).where(and(eq(fintsZugaenge.connectionId, verbindungId), eq(fintsZugaenge.userId, actor))));
}
