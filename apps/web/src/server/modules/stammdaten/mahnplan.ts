import { type Mahnplan, mahnplanSchema } from "@haben/core";
import { eq, isNotNull } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { companyMahnplan, contactMahnplan } from "../../db/openbuch/mahnen.ts";

/* Mahnplan der Firma und der Kunden (mahnplanSchema in @haben/core); was davon für einen Kunden gilt, sagt geltenderMahnplan */

export async function firmenMahnplan(q: Db | Tx = db): Promise<Mahnplan | null> {
  const [row] = await q.select({ mahnplan: companyMahnplan.mahnplan }).from(companyMahnplan).where(eq(companyMahnplan.id, 1));
  return row?.mahnplan ? mahnplanSchema.parse(row.mahnplan) : null;
}

export async function setzeFirmenMahnplan(tx: Tx, mahnplan: Mahnplan): Promise<void> {
  await tx.update(companyMahnplan).set({ mahnplan }).where(eq(companyMahnplan.id, 1));
}

export async function speichereFirmenMahnplan(actor: string, mahnplan: Mahnplan): Promise<void> {
  await withActor(actor, (tx) => setzeFirmenMahnplan(tx, mahnplan));
}

/** Eigene Pläne je Kunde; wer keinen hat, fehlt */
export async function kundenMahnplaene(q: Db | Tx = db): Promise<Map<string, Mahnplan>> {
  const rows = await q.select().from(contactMahnplan).where(isNotNull(contactMahnplan.mahnplan));
  return new Map(rows.map(({ id, mahnplan }) => [id, mahnplanSchema.parse(mahnplan)]));
}

export async function kundenMahnplan(contactId: string, q: Db | Tx = db): Promise<Mahnplan | null> {
  const [row] = await q.select().from(contactMahnplan).where(eq(contactMahnplan.id, contactId));
  return row?.mahnplan ? mahnplanSchema.parse(row.mahnplan) : null;
}

export async function setzeKundenMahnplan(tx: Tx, contactId: string, mahnplan: Mahnplan | null): Promise<void> {
  await tx.update(contactMahnplan).set({ mahnplan }).where(eq(contactMahnplan.id, contactId));
}

export async function speichereKundenMahnplan(actor: string, contactId: string, mahnplan: Mahnplan | null): Promise<void> {
  await withActor(actor, (tx) => setzeKundenMahnplan(tx, contactId, mahnplan));
}

/** Beim Zusammenführen: Der bleibende Kontakt behält seinen Plan, ohne eigenen bekommt er den des anderen */
export async function mahnplanUebernehmen(tx: Tx, zielId: string, quelleId: string): Promise<void> {
  const quelle = await kundenMahnplan(quelleId, tx);
  if (quelle && !(await kundenMahnplan(zielId, tx))) await setzeKundenMahnplan(tx, zielId, quelle);
}
