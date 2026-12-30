import { inCents } from "@haben/core";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { partnerTaxInputs } from "../../../db/openbuch/gesellschafter.ts";
import { UserError } from "../../../errors.ts";
import { gbrPartnerNumberSchema } from "../../stammdaten/index.ts";

/** Steuerliche Angaben je Gesellschafter und Jahr, die nicht in den Büchern stehen: Ergänzungsbilanz und Stand laut Bescheid */

const betrag = inCents(z.number().int().min(-100_000_000_000).max(100_000_000_000)).nullable();
const positiv = inCents(z.number().int().min(0, "Der Betrag darf nicht negativ sein.").max(100_000_000_000)).nullable();

export const steuerangabenSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  partnerNumber: gbrPartnerNumberSchema,
  /** Gewinn oder Verlust der Ergänzungsbilanz und ihr Kapital am Ende des Jahres */
  ergaenzungsergebnis: betrag,
  ergaenzungskapital: betrag,
  /** Zu Beginn des Jahres laut Feststellungsbescheid (§ 15a Abs. 4 EStG) */
  verrechenbar: positiv,
  haftungGenutzt: positiv,
  ausgeglichen: positiv,
});
export type Steuerangaben = z.output<typeof steuerangabenSchema>;

const t = partnerTaxInputs;
const FELDER = {
  year: t.year,
  partnerNumber: t.partnerNumber,
  ergaenzungsergebnis: t.supplementaryResult,
  ergaenzungskapital: t.supplementaryCapital,
  verrechenbar: t.offsettableLoss,
  haftungGenutzt: t.liabilityUsed,
  ausgeglichen: t.deductedLosses,
};

export const steuerangabenAb = async (von: number, bis: number, q: Db | Tx = db): Promise<Steuerangaben[]> =>
  q
    .select(FELDER)
    .from(t)
    .where(and(gte(t.year, von), lte(t.year, bis)));

/** Speichert die Angaben eines Gesellschafters; ohne einen einzigen Betrag bleibt keine Zeile */
export async function steuerangabenSpeichern(actor: string, input: z.input<typeof steuerangabenSchema>): Promise<void> {
  const { year, partnerNumber, ...a } = steuerangabenSchema.parse(input);
  const werte = {
    supplementaryResult: a.ergaenzungsergebnis,
    supplementaryCapital: a.ergaenzungskapital,
    offsettableLoss: a.verrechenbar,
    liabilityUsed: a.haftungGenutzt,
    deductedLosses: a.ausgeglichen,
  };
  await withActor(actor, async (tx) => {
    const p = schema.gbrPartners;
    const [person] = await tx.select({ id: p.id }).from(p).where(eq(p.id, partnerNumber));
    if (!person) throw new UserError("Gesellschafter nicht gefunden.");
    const zeile = and(eq(t.year, year), eq(t.partnerNumber, partnerNumber));
    if (Object.values(werte).every((w) => w === null)) return void (await tx.delete(t).where(zeile));
    await tx
      .insert(t)
      .values({ year, partnerNumber, ...werte })
      .onConflictDoUpdate({ target: [t.year, t.partnerNumber], set: { ...werte, updatedAt: sql`now()` } });
  });
}
