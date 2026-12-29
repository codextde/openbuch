import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { zahlungsverkehr } from "../../db/openbuch/zahlungsauftraege.ts";
import { fintsConfigured } from "../bank/index.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Schalter für das Senden an die Bank. Er ist aus, bis der Inhaber ihn einschaltet und bestätigt, dass er OpenBuch für sich
 * selbst betreibt: Wer für andere Zahlungen auslöst, braucht dafür eine Erlaubnis der BaFin (§ 1 Abs. 1 Satz 2 Nr. 7, § 10 ZAG).
 */

export const sendeneinstellungSchema = z
  .object({
    aktiv: z.boolean(),
    selbstBetrieben: z.boolean().default(false),
    zweitePersonAb: z.number().int().min(1).max(99_999_999_999).nullable(),
  })
  .refine((e) => !e.aktiv || e.selbstBetrieben, { message: "Bestätige, dass du OpenBuch für dein eigenes Unternehmen betreibst.", path: ["selbstBetrieben"] });

export async function sendeneinstellung(q: Db | Tx = db): Promise<{ aktiv: boolean; zweitePersonAb: number | null }> {
  const [row] = await q.select().from(zahlungsverkehr);
  return { aktiv: (row?.aktiv ?? false) && fintsConfigured(), zweitePersonAb: row?.zweitePersonAb ?? null };
}

/** Personen, die senden dürfen: Inhaber mit offenem Zugang */
async function berechtigte(q: Db | Tx = db): Promise<number> {
  const u = schema.user;
  const [row] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(u)
    .where(and(eq(u.role, "inhaber"), isNull(u.lockedAt)));
  return row!.n;
}

/** Für die Einstellungen: der Schalter, ob FinTS da ist und ob es eine zweite Person gibt */
export async function sendeneinstellungLaden() {
  const [einstellung, personen] = await Promise.all([sendeneinstellung(), berechtigte()]);
  return { ...einstellung, fints: fintsConfigured(), personen };
}

export async function sendeneinstellungSpeichern(actor: string, { aktiv, zweitePersonAb }: z.output<typeof sendeneinstellungSchema>): Promise<void> {
  if (aktiv && !fintsConfigured()) throw new ZahlungError("FinTS ist auf diesem Server nicht eingerichtet, OpenBuch kann nichts an die Bank senden.");
  const werte = { aktiv, zweitePersonAb, updatedBy: actor, updatedAt: new Date() };
  await withActor(actor, async (tx) => {
    if (aktiv && zweitePersonAb !== null && (await berechtigte(tx)) < 2)
      throw new ZahlungError("Für die Freigabe durch eine zweite Person brauchst du einen zweiten Zugang mit der Rolle Inhaber.");
    await tx.insert(zahlungsverkehr).values(werte).onConflictDoUpdate({ target: zahlungsverkehr.id, set: werte });
  });
}
