import { monatsgrenzen } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { lohnnotizen } from "../../db/openbuch/lohn-notizen.ts";
import { LohnError } from "./employees.ts";

/* Notiz an die Person auf ihrer Entgeltabrechnung; mit dem Festschreiben steht sie im PDF und bleibt */

const NOTIZ_MAX = 250;

export const notizSchema = z.object({
  payslipId: z.uuid(),
  text: z
    .string()
    .trim()
    .max(NOTIZ_MAX, `Die Notiz hat höchstens ${NOTIZ_MAX} Zeichen.`)
    .transform((t) => t.replace(/\s+/g, " ")),
});

const imMonat = (employeeId: string, jahr: number, monat: number) =>
  and(eq(lohnnotizen.employeeId, employeeId), eq(lohnnotizen.monat, monatsgrenzen(jahr, monat).erster));

export async function notizVon(q: Db | Tx, employeeId: string, jahr: number, monat: number): Promise<string | null> {
  const [zeile] = await q
    .select({ text: lohnnotizen.text })
    .from(lohnnotizen)
    .where(imMonat(employeeId, jahr, monat));
  return zeile?.text ?? null;
}

/** Notizen eines Monats je Person */
export async function notizenDesMonats(jahr: number, monat: number): Promise<Record<string, string>> {
  const zeilen = await db
    .select()
    .from(lohnnotizen)
    .where(eq(lohnnotizen.monat, monatsgrenzen(jahr, monat).erster));
  return Object.fromEntries(zeilen.map((z) => [z.employeeId, z.text]));
}

/** Leerer Text nimmt die Notiz heraus */
export async function saveNotiz(actor: string, input: z.input<typeof notizSchema>): Promise<void> {
  const { payslipId, text } = notizSchema.parse(input);
  await withActor(actor, async (tx) => {
    const { payslips } = schema;
    const [p] = await tx.select().from(payslips).where(eq(payslips.id, payslipId)).for("update");
    if (!p) throw new LohnError("Die Abrechnung gibt es nicht.");
    if (p.lockedAt) throw new LohnError("Die Abrechnung ist festgeschrieben, ihre Notiz bleibt. Ändern geht nur mit Storno.");
    if (text === "") {
      await tx.delete(lohnnotizen).where(imMonat(p.employeeId, p.year, p.month));
      return;
    }
    await tx
      .insert(lohnnotizen)
      .values({ employeeId: p.employeeId, monat: monatsgrenzen(p.year, p.month).erster, text })
      .onConflictDoUpdate({ target: [lohnnotizen.employeeId, lohnnotizen.monat], set: { text, updatedAt: new Date() } });
  });
}
