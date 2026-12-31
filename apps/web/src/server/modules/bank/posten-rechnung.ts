import type { Cents } from "@haben/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { posten, postenBewegungen } from "../../db/openbuch/posten.ts";
import { postenBewegung } from "../posten/index.ts";
import { invoiceTotalsById } from "../rechnungen/index.ts";
import { BankError } from "./bank-error.ts";
import { settledOn } from "./settled-amounts.ts";

/*
 * Kaution auf einer eigenen Rechnung (docs/rechnungen-positionen.md#kaution): Sie steht mit der Rechnung schon als Verbindlichkeit im
 * Journal. Als sonstiger Posten lässt sie sich zurückzahlen, auch in Teilen, und bei einem Schaden einbehalten.
 */

export interface Rechnungskaution {
  invoiceId: string;
  nummer: string;
  datum: string;
  kunde: string;
  contactId: string | null;
  kaution: Cents;
  bezahlt: boolean;
}

async function kautionen(q: Db | Tx, invoiceId?: string): Promise<Rechnungskaution[]> {
  const i = schema.invoices;
  const l = schema.invoiceLines;
  const zeilen = await q
    .select({
      invoiceId: i.id,
      nummer: i.number,
      datum: i.issueDate,
      contactId: i.contactId,
      gross: i.gross,
      kunde: sql<string>`coalesce(${schema.contacts.name}, '')`,
    })
    .from(i)
    .leftJoin(schema.contacts, eq(schema.contacts.id, i.contactId))
    .where(
      and(
        ...(invoiceId ? [eq(i.id, invoiceId)] : []),
        eq(i.status, "final"),
        eq(i.kind, "rechnung"),
        sql`exists (select 1 from ${l} where ${l.invoiceId} = ${i.id} and ${l.kaution})`,
        sql`not exists (select 1 from invoices s where s.corrects_id = ${i.id} and s.kind = 'storno' and s.status = 'final')`,
        sql`not exists (select 1 from ${postenBewegungen} where ${postenBewegungen.invoiceId} = ${i.id})`,
      ),
    )
    .orderBy(desc(i.issueDate));
  const summen = await invoiceTotalsById(
    zeilen.map((z) => z.invoiceId),
    q,
  );
  return Promise.all(
    zeilen.map(async ({ gross, nummer, ...z }) => ({
      ...z,
      nummer: nummer ?? "",
      kaution: summen.get(z.invoiceId)?.kaution ?? 0,
      bezahlt: (await settledOn(q, "invoice_id", z.invoiceId)) >= gross,
    })),
  );
}

/** Kautionen aus festgeschriebenen Rechnungen, die noch kein Posten sind */
export const kautionenAusRechnungen = (): Promise<Rechnungskaution[]> => kautionen(db);

/** Übernimmt die Kaution einer bezahlten Rechnung als Posten; gebucht ist sie schon */
export async function kautionUebernehmen(actor: string, invoiceId: string): Promise<{ id: string }> {
  return withActor(actor, async (tx) => {
    await tx
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(inArray(schema.invoices.id, [invoiceId]))
      .for("update");
    const [k] = await kautionen(tx, invoiceId);
    if (!k) throw new BankError("Diese Rechnung trägt keine offene Kaution.");
    if (!k.bezahlt) throw new BankError(`Rechnung ${k.nummer} ist noch nicht ganz bezahlt. Vorher gibt es nichts zurückzuzahlen.`);
    const [neu] = await tx
      .insert(posten)
      .values({
        ...{ art: "kautionErhalten" as const, bezeichnung: `Kaution aus Rechnung ${k.nummer}`, partner: k.kunde.slice(0, 200), contactId: k.contactId },
        ...{ beginn: k.datum, betrag: k.kaution, createdBy: actor },
      })
      .returning({ id: posten.id });
    await postenBewegung(tx, { postenId: neu!.id }, { invoiceId, datum: k.datum, betrag: k.kaution, text: `Rechnung ${k.nummer}` });
    return { id: neu!.id };
  });
}
