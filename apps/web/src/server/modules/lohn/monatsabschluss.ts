import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { festschreiben } from "./payroll.ts";

export const monatFestschreibenSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  gegengeprueft: z.boolean().default(false),
});

/**
 * Schreibt alle Entwürfe des Monats fest, jeden in einer eigenen Transaktion: Scheitert einer, bleiben die übrigen
 * festgeschrieben, und ein zweiter Lauf nimmt nur noch, was offen ist.
 */
export async function monatFestschreiben(actor: string, input: z.input<typeof monatFestschreibenSchema>, heute: string) {
  const { year, month, gegengeprueft } = monatFestschreibenSchema.parse(input);
  const p = schema.payslips;
  const entwuerfe = await db
    .select({ id: p.id, mitarbeiter: p.mitarbeiter })
    .from(p)
    .where(and(eq(p.year, year), eq(p.month, month), isNull(p.lockedAt)))
    .orderBy(asc(p.createdAt));
  const fehler: { name: string; meldung: string }[] = [];
  for (const { id, mitarbeiter } of entwuerfe) {
    try {
      await festschreiben(actor, { id, gegengeprueft }, heute);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      fehler.push({ name: `${mitarbeiter.vorname} ${mitarbeiter.nachname}`, meldung: error.message });
    }
  }
  return { festgeschrieben: entwuerfe.length - fehler.length, fehler };
}
