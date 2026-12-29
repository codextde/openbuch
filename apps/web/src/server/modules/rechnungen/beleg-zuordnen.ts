import type { BelegEmpfaenger } from "@haben/core";
import type { Buyer } from "@haben/dokumente";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { belegKontakte } from "../../db/openbuch/kontakte.ts";
import { UserError } from "../../errors.ts";
import { contactRoleProblem, heutigeKontaktId, laufkundschaftId } from "../stammdaten/index.ts";
import type { BelegSchluessel } from "./beleg-empfaenger.ts";

/*
 * Zu welchem Kontakt ein festgeschriebener Beleg heute gehört, und „Als Kontakt speichern“: Der ganze Vorgang mit der
 * Laufkundschaft zählt danach für den neuen Kontakt. Die Belege bleiben, wie sie ausgestellt wurden (§ 146 Abs. 4 AO).
 */

interface MitKontakt<I extends string | null> {
  id: string;
  contactId: I;
}

/** Wie haben_openbuch_kontakt in SQL: der zugeordnete Kontakt, das Ziel einer Zusammenführung oder der am Beleg */
export async function kontaktIdZumBeleg<I extends string | null>({ id, contactId }: MitKontakt<I>, q: Db | Tx = db): Promise<I> {
  const [zugeordnet] = await q.select({ contactId: belegKontakte.contactId }).from(belegKontakte).where(eq(belegKontakte.id, id));
  return (await heutigeKontaktId(zugeordnet?.contactId ?? contactId, q)) as I;
}

export async function gleicherKunde(a: MitKontakt<string | null>, b: MitKontakt<string | null>, q: Db | Tx = db): Promise<boolean> {
  return (await kontaktIdZumBeleg(a, q)) === (await kontaktIdZumBeleg(b, q));
}

/** Kunde eines neuen Belegs: Nennt er denselben Kontakt wie der, auf den er sich bezieht, gilt dessen heutiger */
export async function kundeDesFolgebelegs(
  tx: Tx,
  contactId: string | null,
  { invoiceId, quoteId }: { invoiceId?: string | null | undefined; quoteId?: string | null | undefined },
): Promise<string | null> {
  const { invoices, quotes } = schema;
  const [bezug] = invoiceId
    ? await tx.select({ id: invoices.id, contactId: invoices.contactId }).from(invoices).where(eq(invoices.id, invoiceId))
    : quoteId
      ? await tx.select({ id: quotes.id, contactId: quotes.contactId }).from(quotes).where(eq(quotes.id, quoteId))
      : [];
  return bezug?.contactId === contactId ? kontaktIdZumBeleg(bezug, tx) : heutigeKontaktId(contactId, tx);
}

/** Eigener Empfänger, wie ihn ein Beleg nennt; null, wenn dort die Anschrift am Kontakt gilt */
export function empfaengerAusKaeufer(buyer: Buyer | null | undefined): BelegEmpfaenger | null {
  if (!buyer?.eigenerEmpfaenger) return null;
  const { name, adresszusatz = "", strasse, plz, ort, land, email = "", ustId = "", gln = "" } = buyer;
  return { name, adresszusatz, strasse, plz, ort, land, email, ustId, gln };
}

interface Glied {
  id: string;
  tabelle: typeof belegKontakte.$inferInsert.tabelle;
  entwurf: boolean;
}

/**
 * Der Vorgang um einen Beleg der Laufkundschaft: Storno, Korrektur, Ersatz, Revision und die Lieferscheine seiner Bestätigung
 * gehören immer dazu; zwischen Angebot, Bestätigung, Abschlag und Rechnung zählt der gleiche Name, weil sich der Empfänger im
 * Entwurf ändern lässt.
 */
async function vorgang(tx: Tx, start: string, laufkundschaft: string): Promise<Glied[]> {
  const rows = await tx.execute<{ id: string; tabelle: Glied["tabelle"]; entwurf: boolean }>(sql`
    with recursive einmal(id, tabelle, entwurf, name) as (
      select i.id, 'invoices', i.status = 'draft', coalesce(i.buyer ->> 'name', e.empfaenger ->> 'name')
        from invoices i left join openbuch_beleg_empfaenger e on e.invoice_id = i.id where i.contact_id = ${laufkundschaft}
      union all
      select q.id, 'quotes', q.status = 'draft', coalesce(q.buyer ->> 'name', e.empfaenger ->> 'name')
        from quotes q left join openbuch_beleg_empfaenger e on e.quote_id = q.id where q.contact_id = ${laufkundschaft}
      union all
      select id, 'order_confirmations', false, document #>> '{buyer,name}' from order_confirmations where contact_id = ${laufkundschaft}
      union all
      select id, 'delivery_notes', false, document #>> '{buyer,name}' from delivery_notes where contact_id = ${laufkundschaft}
    ), bezuege(a, b, immer) as (
      select id, corrects_id, true from invoices
      union all select id, replaces_invoice_id, true from invoices
      union all select id, replaces_quote_id, true from quotes
      union all select id, quote_id, true from order_confirmations
      union all select id, order_confirmation_id, true from delivery_notes
      union all select id, invoice_id, true from delivery_notes
      union all select id, replaces_id, true from delivery_notes
      union all select id, quote_id, false from invoices
      union all select id, order_confirmation_id, false from invoices
      union all select invoice_id, delivery_note_id, false from invoice_lines
      union all select invoice_id, deduction_of, false from invoice_lines
    ), kanten(a, b) as (
      select a, b from bezuege join einmal x on x.id = a join einmal y on y.id = b where immer or lower(x.name) = lower(y.name)
    ), kette(id) as (
      select id from einmal where id = ${start}
      union
      select case when kanten.a = kette.id then kanten.b else kanten.a end from kanten join kette on kette.id in (kanten.a, kanten.b)
    )
    select id, tabelle, entwurf from einmal join kette using (id) order by id`);
  return [...rows];
}

/** Angebote vor Rechnungen, je nach Kennung, wie beim Speichern eines Entwurfs (invoice-drafts.ts) */
async function sperren(tx: Tx, glieder: readonly Glied[]) {
  const ids = (tabelle: Glied["tabelle"]) => glieder.filter((g) => g.tabelle === tabelle).map((g) => g.id);
  for (const [tabelle, name] of [
    [schema.quotes, "quotes"],
    [schema.invoices, "invoices"],
  ] as const) {
    if (ids(name).length > 0)
      await tx
        .select({ id: tabelle.id })
        .from(tabelle)
        .where(inArray(tabelle.id, ids(name)))
        .orderBy(tabelle.id)
        .for("update");
  }
}

/** Ein Storno, das gleichzeitig entstand, steht erst nach der Sperre da: lesen und sperren, bis nichts mehr dazukommt */
async function gesperrterVorgang(tx: Tx, start: string, laufkundschaft: string, gesperrt = 0): Promise<Glied[]> {
  const glieder = await vorgang(tx, start, laufkundschaft);
  if (glieder.length <= gesperrt) return glieder;
  await sperren(tx, glieder);
  return gesperrterVorgang(tx, start, laufkundschaft, glieder.length);
}

export async function belegKontaktZuordnen(actor: string, beleg: BelegSchluessel, contactId: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const tabelle = "invoiceId" in beleg ? schema.invoices : schema.quotes;
    const id = "invoiceId" in beleg ? beleg.invoiceId : beleg.quoteId;
    const [zeile] = await tx.select({ contactId: tabelle.contactId, status: tabelle.status }).from(tabelle).where(eq(tabelle.id, id));
    if (!zeile) throw new UserError("Beleg nicht gefunden.");
    const laufkundschaft = await laufkundschaftId(tx);
    if (!laufkundschaft || zeile.contactId !== laufkundschaft) throw new UserError("Der Beleg gehört schon zu einem Kontakt.");
    if (zeile.status === "draft") throw new UserError("Wähle den Kontakt im Entwurf.");
    const problem = await contactRoleProblem(tx, contactId, "kunde");
    if (problem) throw new UserError(problem);
    const glieder = await gesperrterVorgang(tx, id, laufkundschaft);
    const fest = glieder.filter((g) => !g.entwurf);
    await tx
      .insert(belegKontakte)
      .values(fest.map((g) => ({ id: g.id, tabelle: g.tabelle, contactId })))
      .onConflictDoUpdate({ target: belegKontakte.id, set: { contactId } });
    const entwuerfe = glieder.filter((g) => g.entwurf).map((g) => g.id);
    const { invoices, quotes, deliveryNoteDrafts } = schema;
    if (entwuerfe.length > 0) {
      await tx.update(invoices).set({ contactId }).where(inArray(invoices.id, entwuerfe));
      await tx.update(quotes).set({ contactId }).where(inArray(quotes.id, entwuerfe));
    }
    await tx
      .update(deliveryNoteDrafts)
      .set({ contactId })
      .where(
        and(
          eq(deliveryNoteDrafts.contactId, laufkundschaft),
          inArray(
            deliveryNoteDrafts.invoiceId,
            glieder.map((g) => g.id),
          ),
        ),
      );
  });
}
