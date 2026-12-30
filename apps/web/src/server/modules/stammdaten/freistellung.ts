import { addDays } from "@haben/core";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { removeFiles, unusedFiles } from "../../datei-entfernen.ts";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { exemptionCertificates } from "../../db/openbuch/freistellung.ts";
import { UserError } from "../../errors.ts";
import { type AttachmentFile, attachmentFileProblem, storeAttachmentFile } from "../../pdf-anhang.ts";

/*
 * Freistellungsbescheinigung nach § 48b EStG. Mit ihr zahlt ein Unternehmer als Kunde die Bauleistung ohne den Steuerabzug von
 * 15 % (§ 48 Abs. 2 Satz 1 EStG: sie muss bei der Zahlung gültig sein). Die Rechnung nennt sie und trägt sie als Anhang.
 */

class FreistellungError extends UserError {}

const t = exemptionCertificates;
export type Freistellung = typeof t.$inferSelect;

export const freistellungSchema = z
  .object({
    number: z.string().trim().min(1, "Gib die Nummer der Bescheinigung an.").max(60),
    taxOffice: z.string().trim().min(1, "Gib das Finanzamt an, das sie ausgestellt hat.").max(120),
    validFrom: z.iso.date("Wähle, ab wann sie gilt."),
    validTo: z.iso.date("Wähle, bis wann sie gilt."),
    preselect: z.boolean(),
  })
  .refine((f) => f.validTo >= f.validFrom, { path: ["validTo"], message: "Das Ende liegt vor dem Beginn." });

export const listFreistellungen = (q: Db | Tx = db): Promise<Freistellung[]> => q.select().from(t).orderBy(desc(t.validTo), desc(t.createdAt));

/** Die Bescheinigung, die am Tag gilt; bei mehreren die mit dem spätesten Ende */
export async function freistellungAm(tag: string, q: Db | Tx = db): Promise<Freistellung | undefined> {
  const [row] = await q
    .select()
    .from(t)
    .where(and(lte(t.validFrom, tag), gte(t.validTo, tag)))
    .orderBy(desc(t.validTo), desc(t.createdAt))
    .limit(1);
  return row;
}

/** Bescheinigungen für eine Rechnung: die vom Rechnungstag und, falls sie bis zur Zahlung abläuft, auch die vom Tag der Fälligkeit */
export async function freistellungenZur({ issueDate, dueDate }: { issueDate: string; dueDate?: string | null }, q: Db | Tx = db): Promise<Freistellung[]> {
  const [vomRechnungstag, beiZahlung] = [await freistellungAm(issueDate, q), dueDate ? await freistellungAm(dueDate, q) : undefined];
  if (!vomRechnungstag || !beiZahlung) return [vomRechnungstag ?? beiZahlung].filter((f) => f !== undefined);
  return vomRechnungstag.id === beiZahlung.id || vomRechnungstag.validTo >= dueDate! ? [vomRechnungstag] : [vomRechnungstag, beiZahlung];
}

export async function speichereFreistellung(actor: string, eingabe: z.input<typeof freistellungSchema>, file: AttachmentFile): Promise<Freistellung> {
  const werte = freistellungSchema.parse(eingabe);
  const problem = attachmentFileProblem(file);
  if (problem) throw new FreistellungError(problem);
  return withActor(actor, async (tx) => {
    const datei = await storeAttachmentFile(tx, file);
    return (
      await tx
        .insert(t)
        .values({ ...werte, ...datei })
        .returning()
    )[0]!;
  });
}

export async function freistellungVorauswaehlen(actor: string, id: string, preselect: boolean): Promise<void> {
  const rows = await withActor(actor, (tx) => tx.update(t).set({ preselect }).where(eq(t.id, id)).returning({ id: t.id }));
  if (rows.length === 0) throw new FreistellungError("Bescheinigung nicht gefunden.");
}

/** Rechnungen, die sie tragen, behalten ihre Kopie */
export async function loescheFreistellung(actor: string, id: string): Promise<void> {
  const unbenutzt = await withActor(actor, async (tx) => {
    const [weg] = await tx.delete(t).where(eq(t.id, id)).returning({ sha256: t.sha256 });
    if (!weg) throw new FreistellungError("Bescheinigung nicht gefunden.");
    return unusedFiles(tx, [weg.sha256]);
  });
  await removeFiles(unbenutzt);
}

/** Bescheinigungen, die bis zum Tag `bis` ablaufen und an die sich keine andere anschließt */
export async function ablaufendeFreistellungen(bis: string, q: Db | Tx = db): Promise<Freistellung[]> {
  const alle = await listFreistellungen(q);
  const lueckenlos = ({ id, validTo }: Freistellung) => alle.some((f) => f.id !== id && f.validFrom <= addDays(validTo, 1) && f.validTo > validTo);
  return alle.filter((f) => f.validTo <= bis && !lueckenlos(f));
}
