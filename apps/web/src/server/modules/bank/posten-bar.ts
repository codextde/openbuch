import { inCents, POSTEN_TEILE, postenKassePosting } from "@haben/core";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { bewegungPruefen, ladePosten, postenBewegung, postenText } from "../posten/index.ts";
import { assertNeverNegative, CashError, type CashEntry, nextNumber } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";
import { insertCashEntry } from "./settlement-store.ts";

/* Sonstige Posten bar (docs/sonstige-posten.md): Kaution, Darlehen oder Reisekosten als Zeile im Kassenbuch. Storniert wird dort */

export const postenBarSchema = z.object({
  postenId: z.uuid(),
  teil: z.enum(POSTEN_TEILE).default("kapital"),
  date: z.iso.date(),
  /** Eingang positiv, Ausgang negativ */
  amount: inCents(z.number().int().min(-100_000_000).max(100_000_000)),
});

export function buchePostenBar(actor: string, input: z.input<typeof postenBarSchema>, today: string): Promise<CashEntry> {
  const { postenId, teil, date, amount } = postenBarSchema.parse(input);
  if (date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const posten = await ladePosten(tx, postenId);
    await bewegungPruefen(tx, posten, teil, amount);
    const books = await openBooks(tx);
    const id = crypto.randomUUID();
    const text = postenText(posten, teil);
    const lines = postenKassePosting(posten, amount, books.kontenrahmen, teil);
    const journalEntryId = await post(tx, books, { date, description: text, sourceType: "kasse", sourceId: id, lines });
    const [zeile] = await insertCashEntry(tx, { id, number: await nextNumber(tx), date, amount, kind: "posten", text, journalEntryId });
    await postenBewegung(tx, { postenId, teil }, { cashEntryId: id });
    await assertNeverNegative(tx, date, 0);
    return zeile!;
  });
}
