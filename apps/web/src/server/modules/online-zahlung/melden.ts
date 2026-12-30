import { formatCurrency } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { benachrichtige, personen } from "../benachrichtigung/index.ts";
import type { Zahlung } from "./zahlungen.ts";

/** Ein Kunde hat online bezahlt; dieselbe Zahlung meldet OpenBuch nur einmal, auch wenn Anbieter und stündlicher Lauf beide fragen */
export async function meldeBezahlt({ id, invoiceId, amount, currency }: Zahlung): Promise<void> {
  const [rechnung] = await db
    .select({ number: schema.invoices.number, kunde: schema.contacts.name })
    .from(schema.invoices)
    .leftJoin(schema.contacts, eq(schema.contacts.id, schema.invoices.contactId))
    .where(eq(schema.invoices.id, invoiceId));
  await benachrichtige(
    db,
    (await personen()).map((person) => person.id),
    {
      art: "portal",
      schluessel: `onlinezahlung:${id}`,
      titel: `Rechnung ${rechnung?.number ?? ""} online bezahlt`,
      text: [formatCurrency(amount, currency), rechnung?.kunde && `von ${rechnung.kunde}`].filter(Boolean).join(" "),
      pfad: `/rechnungen/${invoiceId}`,
    },
  );
}
