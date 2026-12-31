import { datumText } from "@haben/core";
import { eq } from "drizzle-orm";
import { ZAHLUNG_FRAGE } from "../../../../lib/zahlung-frage.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { type BelegDerZahlung, belegeZuUmsaetzen, UMHAENGBAR } from "./zahlung-zum-beleg.ts";

/*
 * Ist ein Beleg bezahlt, bevor er gebucht ist, kommt seine Abbuchung oft vor der Buchung. Solange wartet sie: Eine Regel oder ein
 * gelernter Vorschlag buchte die Ausgabe sonst ein zweites Mal, und der Beleg bliebe offen. Mit dem Buchen des Belegs ordnet
 * OpenBuch sie zu (zahlung-umhaengen.ts). Gehört sie nur wahrscheinlich dazu, fragt der Bankabgleich einmal.
 */

const belegName = ({ name, nummer }: BelegDerZahlung) => `${nummer ? `Beleg ${nummer}` : "Beleg ohne Nummer"}${name ? ` von ${name}` : ""}`;
const belegNamen = (belege: readonly BelegDerZahlung[]) => belege.map(belegName).join(" und ");

/** Vor jeder Zuordnung einer Abbuchung (settlement-store.ts), gleich auf welchem Weg sie kommt */
export async function pruefeWartetNicht(
  tx: Tx,
  ziel: { transactionId: string; kind: string; documentId?: string | null; invoiceId?: string | null },
): Promise<void> {
  const t = schema.bankTransactions;
  const umsaetze = await tx.select({ id: t.id, amount: t.amount }).from(t).where(eq(t.id, ziel.transactionId));
  const zahlung = (await belegeZuUmsaetzen(umsaetze, tx)).get(ziel.transactionId);
  if (!zahlung?.stand || zahlung.belege.some((b) => b.documentId === ziel.documentId)) return;
  const namen = belegNamen(zahlung.belege);
  if (zahlung.stand === "wartet")
    throw new UserError(
      `Diese Abbuchung bezahlt ${namen}, noch nicht gebucht. Buche den Beleg, dann ordnet OpenBuch sie ihm zu. Soll sie woandershin, wähle am Umsatz „Gehört nicht dazu“.`,
    );
  if (zahlung.stand === "doppelt") {
    if (!(UMHAENGBAR as readonly string[]).includes(ziel.kind)) return;
    throw new UserError(
      `${namen} ist schon am ${datumText(zahlung.bezahltAm!)} bezahlt, diese Abbuchung zahlt dasselbe noch einmal. Behalte sie am Umsatz als Forderung, oder wähle dort „Anders zuordnen“.`,
    );
  }
  // Wer sie einer anderen Rechnung oder einem anderen Beleg zuordnet, hat die Frage beantwortet
  if (ziel.documentId || ziel.invoiceId) return;
  throw new UserError(`Gehört diese Abbuchung zu ${namen}? Öffne den Umsatz und antworte mit „Ja“ oder „Nein“. Gebucht ist noch nichts.`, {
    felder: [ZAHLUNG_FRAGE],
  });
}
