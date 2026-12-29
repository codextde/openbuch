import { formatEuro, kartenZurAuszahlung, type OffeneKartenzahlung } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { kartenauszahlungen } from "../../db/openbuch/kasse.ts";
import { allocateIn, allocateSplitIn } from "./allocation.ts";
import { BankError } from "./bank-error.ts";
import { lockCash } from "./cash-lock.ts";
import { offeneKartenzahlungen } from "./kartenzahlungen-lesen.ts";
import { lockTransaction } from "./payment-booking.ts";

/* Auszahlung eines Kartenanbieters den Kartenzahlungen aus dem Kassenbuch zuordnen */

export const kartenauszahlungSchema = z.object({
  transactionId: z.uuid(),
  zeilen: z.array(z.uuid()).min(1, "Wähle die Kartenzahlungen, die der Anbieter auszahlt.").max(200),
});

/**
 * Bucht die Kartenzahlungen brutto auf Geldtransit, den Abzug des Anbieters als Gebühr ohne Vorsteuer. Weist seine
 * Abrechnung Umsatzsteuer oder § 13b aus, gehört die Gebühr stattdessen auf deren Beleg; das geht über „Aufteilen“.
 */
export async function ordneKartenauszahlungZu(actor: string, input: z.input<typeof kartenauszahlungSchema>): Promise<void> {
  const { transactionId, zeilen } = kartenauszahlungSchema.parse(input);
  await withActor(actor, async (tx) => {
    // Erst die Kasse, dann der Umsatz (lockCash)
    await lockCash(tx);
    const offene = new Map((await offeneKartenzahlungen(tx)).map((o) => [o.id, o]));
    const gewaehlt = [...new Set(zeilen)].map((id) => offene.get(id));
    if (!gewaehlt.every((g): g is OffeneKartenzahlung => g !== undefined)) {
      throw new BankError("Eine der Kartenzahlungen ist nicht mehr offen. Lade die Seite neu.");
    }
    const umsatz = await lockTransaction(tx, transactionId);
    if (umsatz.amount <= 0) throw new BankError("Eine Auszahlung ist ein Eingang.");
    if (umsatz.open !== umsatz.amount) throw new BankError("Der Umsatz ist schon teilweise zugeordnet.");
    const brutto = gewaehlt.reduce((s, g) => s + g.betrag, 0);
    const gebuehr = umsatz.open - brutto;
    if (gebuehr > 0) throw new BankError(`Die Auszahlung ist um ${formatEuro(gebuehr)} höher als die gewählten Kartenzahlungen.`);
    if (gebuehr === 0) await allocateIn(tx, { kind: "geldtransit", transactionId, amount: brutto });
    else
      await allocateSplitIn(tx, {
        transactionId,
        parts: [
          { kind: "geldtransit", amount: brutto },
          { kind: "gebuehren", amount: gebuehr },
        ],
      });
    const a = schema.allocations;
    const [transit] = await tx
      .select({ id: a.id })
      .from(a)
      .where(
        and(
          eq(a.transactionId, transactionId),
          eq(a.kind, "geldtransit"),
          isNull(a.reversesId),
          sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
        ),
      );
    await tx.insert(kartenauszahlungen).values(gewaehlt.map((g) => ({ cashEntryId: g.id, allocationId: transit!.id, createdBy: actor })));
  });
}

export interface Kartenauszahlung {
  offene: OffeneKartenzahlung[];
  /** Vorbelegte Auswahl, wenn der Umsatz nach einer Auszahlung aussieht */
  vorschlag: string[] | null;
}

/** Offene Kartenzahlungen zu einem ganz offenen Eingang; null, wenn es keine gibt */
export async function kartenauszahlungZu(umsatz: {
  amount: number;
  open: number;
  bookingDate: string;
  counterpartyName: string;
  purpose: string;
}): Promise<Kartenauszahlung | null> {
  if (umsatz.amount <= 0 || umsatz.open !== umsatz.amount) return null;
  const offene = (await offeneKartenzahlungen()).filter((o) => o.datum <= umsatz.bookingDate);
  return offene.length > 0 ? { offene, vorschlag: kartenZurAuszahlung(umsatz, offene)?.map((o) => o.id) ?? null } : null;
}
