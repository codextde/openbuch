import { desc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { quoteBilledProblem } from "./confirmation-invoice.ts";
import { billableDeliveryNotes } from "./delivery-note-billable.ts";
import { confirmationDeliveryState } from "./delivery-notes-read.ts";
import { listQuotes } from "./quotes-read.ts";

/*
 * Was sich an einen Kunden noch berechnen lässt, wenn man eine neue Rechnung an ihn beginnt: Angebote, Auftragsbestätigungen und
 * Lieferscheine. Ob daraus wirklich eine Rechnung wird, prüft beim Übernehmen der Weg, den es dafür schon gibt.
 */

/** So viele jüngste Auftragsbestätigungen schaut die Auswahl durch; ältere öffnet man in ihrer Liste */
const BESTAETIGUNGEN = 25;

/** `ohneWahl`: Der Kunde muss nichts mehr wählen und es gibt keinen Zahlungsplan, dann reicht ein Klick */
export async function offeneAngebote(contactId: string, today: string) {
  const { quotes, quoteLines, orderConfirmations, invoices } = schema;
  const offen = (await listQuotes(today)).filter(
    (q) => q.contactId === contactId && (q.listStatus === "offen" || q.listStatus === "angenommen") && !q.nurLaufend,
  );
  return (
    await Promise.all(
      offen.map(async ({ id, number, issueDate, gross, currency }) => {
        const [[bestaetigt], [berechnet], [quote], lines] = await Promise.all([
          db.select({ id: orderConfirmations.id }).from(orderConfirmations).where(eq(orderConfirmations.quoteId, id)).limit(1),
          db.select({ id: invoices.id }).from(invoices).where(eq(invoices.quoteId, id)).limit(1),
          db.select({ plan: quotes.paymentPlan, recurrence: quotes.recurrence }).from(quotes).where(eq(quotes.id, id)),
          db.select({ kind: quoteLines.kind }).from(quoteLines).where(eq(quoteLines.quoteId, id)),
        ]);
        // Mit Auftragsbestätigung rechnet diese ab, mit Abschlägen die Schlussrechnung auf der Seite des Angebots
        if (bestaetigt || berechnet) return [];
        const ohneWahl = !quote?.recurrence && !quote?.plan.length && lines.every((line) => line.kind === null);
        return [{ id, number: number ?? "", issueDate, gross, currency, ohneWahl }];
      }),
    )
  ).flat();
}

export async function offeneBestaetigungen(contactId: string) {
  const { orderConfirmations: c } = schema;
  const rows = await db
    .select({ id: c.id, number: c.number, issueDate: c.issueDate, quoteId: c.quoteId })
    .from(c)
    .where(eq(heutigerKontakt(c.id, c.contactId), contactId))
    .orderBy(desc(c.issueDate), desc(c.number))
    .limit(BESTAETIGUNGEN);
  const offen = await Promise.all(
    rows.map(async ({ quoteId, ...row }) => {
      if (await quoteBilledProblem(quoteId, undefined, row.id)) return [];
      const lines = (await confirmationDeliveryState(row.id))?.lines ?? [];
      const berechnet = (line: (typeof lines)[number]) => line.invoiced + line.invoicedInDrafts;
      if (!lines.some((line) => berechnet(line) < line.confirmed)) return [];
      return [{ ...row, teilweise: lines.some((line) => berechnet(line) > 0) }];
    }),
  );
  return offen.flat();
}

export const offeneLieferscheine = async (contactId: string) => (await billableDeliveryNotes()).filter((note) => note.contactId === contactId);
