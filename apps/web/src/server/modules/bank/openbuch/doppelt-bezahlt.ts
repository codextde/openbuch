import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { mitSperrkonflikt } from "../../../db/sperrkonflikt.ts";
import { posten } from "../../../db/openbuch/posten.ts";
import { UserError } from "../../../errors.ts";
import { postenAnlegenIn } from "../../posten/index.ts";
import { allocateIn } from "../allocation.ts";
import { lockTransaction } from "../payment-booking.ts";
import { belegeZuUmsaetzen } from "./zahlung-zum-beleg.ts";

export const rueckforderungSchema = z.object({ transactionId: z.uuid() });

/**
 * Eine Abbuchung, die eine bezahlte Rechnung noch einmal bezahlt, bleibt als Forderung an den Lieferanten offen, bis das Geld
 * zurückkommt: ohne Wirkung auf Gewinn und Umsatzsteuer. Je Abbuchung gibt es einen Posten, ein zweiter Klick bucht nicht noch einmal.
 */
export async function alsRueckforderung(actor: string, { transactionId }: z.output<typeof rueckforderungSchema>): Promise<{ postenId: string }> {
  return mitSperrkonflikt(() =>
    withActor(actor, async (tx) => {
      const { open } = await lockTransaction(tx, transactionId);
      const [da] = await tx.select({ id: posten.id }).from(posten).where(eq(posten.id, transactionId));
      if (da && open === 0) return { postenId: transactionId };
      const t = schema.bankTransactions;
      const [umsatz] = await tx.select({ id: t.id, amount: t.amount, tag: t.bookingDate }).from(t).where(eq(t.id, transactionId));
      const zahlung = (await belegeZuUmsaetzen([umsatz!], tx)).get(transactionId);
      if (zahlung?.stand !== "doppelt" || open >= 0) throw new UserError("Daran hat sich inzwischen etwas geändert. Lade die Seite neu.");
      const { documentId, name, nummer } = zahlung.belege[0]!;
      const d = schema.documents;
      const [beleg] = await tx.select({ contactId: d.supplierContactId }).from(d).where(eq(d.id, documentId));
      await postenAnlegenIn(tx, actor, {
        ...{ id: transactionId, art: "rueckforderung", bezeichnung: `Doppelt bezahlt: Beleg ${nummer}`.slice(0, 200), partner: name.slice(0, 200) },
        ...{ contactId: beleg!.contactId, beginn: umsatz!.tag, betrag: -open },
      });
      await allocateIn(tx, { kind: "posten", transactionId, amount: open, posten: { postenId: transactionId, teil: "kapital" } });
      return { postenId: transactionId };
    }),
  );
}
