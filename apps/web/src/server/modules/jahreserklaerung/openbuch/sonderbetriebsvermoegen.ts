import { inCents, isPersonengesellschaft, type Wirtschaftsjahr } from "@haben/core";
import { and, asc, eq, gte, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { specialAssets } from "../../../db/openbuch/gesellschafter.ts";
import { UserError } from "../../../errors.ts";
import { gbrPartnerNumberSchema, loadCompany } from "../../stammdaten/index.ts";

/*
 * Sonderbetriebsvermögen: Was einem Gesellschafter gehört und dem Betrieb dient, dazu seine Schulden dafür. In die Bilanz der
 * Gesellschaft gehört es nicht (§ 264c Abs. 3 HGB); die Sonderbilanz macht die Steuerberatung, hier steht die Liste dafür.
 */

export const sondervermoegenSchema = z
  .object({
    id: z.uuid().nullable(),
    partnerNumber: gbrPartnerNumberSchema,
    kind: z.enum(["wirtschaftsgut", "schuld"], "Wähle, was es ist."),
    name: z.string().trim().min(1, "Trag ein, was es ist.").max(200),
    since: z.iso.date("Das Datum ist ungültig."),
    until: z.iso.date("Das Datum ist ungültig.").nullable(),
    amount: inCents(z.number().int().min(0, "Der Betrag darf nicht negativ sein.").max(100_000_000_000)),
    note: z.string().trim().max(500).default(""),
  })
  .refine((v) => v.until === null || v.until >= v.since, { message: "Das Ende liegt vor dem Beginn.", path: ["until"] });

const t = specialAssets;

/** Was im Jahr dazugehörte, je Gesellschafter nach Beginn */
export const sondervermoegen = async ({ von, bis }: Wirtschaftsjahr, q: Db | Tx = db) =>
  q
    .select({
      id: t.id,
      partnerNumber: t.partnerNumber,
      partner: schema.gbrPartners.name,
      kind: t.kind,
      name: t.name,
      since: t.since,
      until: t.until,
      amount: t.amount,
      note: t.note,
    })
    .from(t)
    .innerJoin(schema.gbrPartners, eq(schema.gbrPartners.id, t.partnerNumber))
    .where(and(lte(t.since, bis), or(isNull(t.until), gte(t.until, von))))
    .orderBy(asc(t.partnerNumber), asc(t.since), asc(t.name));
export type Sondervermoegen = Awaited<ReturnType<typeof sondervermoegen>>[number];

export async function sondervermoegenSpeichern(actor: string, input: z.input<typeof sondervermoegenSchema>): Promise<void> {
  const parsed = sondervermoegenSchema.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "Eingabe ungültig.");
  const { id, ...werte } = parsed.data;
  await withActor(actor, async (tx) => {
    if (!isPersonengesellschaft((await loadCompany(tx)).rechtsform)) throw new UserError("Sonderbetriebsvermögen gibt es nur in einer Personengesellschaft.");
    const p = schema.gbrPartners;
    const [person] = await tx.select({ id: p.id }).from(p).where(eq(p.id, werte.partnerNumber));
    if (!person) throw new UserError("Gesellschafter nicht gefunden.", { felder: ["partnerNumber"] });
    if (id === null) return void (await tx.insert(t).values(werte));
    const geaendert = await tx.update(t).set(werte).where(eq(t.id, id)).returning({ id: t.id });
    if (geaendert.length === 0) throw new UserError("Der Eintrag ist nicht mehr da. Lade die Seite neu.");
  });
}

export async function sondervermoegenLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const geloescht = await tx.delete(t).where(eq(t.id, id)).returning({ id: t.id });
    if (geloescht.length === 0) throw new UserError("Der Eintrag ist nicht mehr da. Lade die Seite neu.");
  });
}
