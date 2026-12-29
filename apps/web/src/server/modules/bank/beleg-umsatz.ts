import { type BelegUmsaetze, documentOpen } from "@haben/core";
import { eq } from "drizzle-orm";
import { bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { belegUmsatz } from "../../db/openbuch/bankabgleich.ts";
import { offeneGebuehren } from "./openbuch/gebuehrenbeleg.ts";
import type { BelegEingaben, umsaetzeZumBeleg } from "./beleg-umsaetze.ts";

/* Der Umsatz, zu dem ein Beleg hochgeladen ist, steht am Beleg vor allen anderen Vorschlägen */

type Umsaetze = Awaited<ReturnType<typeof umsaetzeZumBeleg>>;
type UmsatzAmBeleg = Umsaetze["treffer"][number]["umsatz"];

export interface MitHochgeladenem extends BelegUmsaetze<UmsatzAmBeleg> {
  /** Hochgeladen zu einem Umsatz über einen anderen Betrag: „Buchen und zuordnen“ geht dann nicht */
  andererBetrag: UmsatzAmBeleg | null;
}

/** Der Umsatz zum hochgeladenen Beleg, solange er ganz offen ist */
export async function umsatzZumHochgeladenen(documentId: string): Promise<UmsatzAmBeleg | null> {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const [zeile] = await db
    .select({
      id: t.id,
      bookingDate: t.bookingDate,
      amount: t.amount,
      open: bankOpenAmountSql.mapWith(Number),
      counterpartyName: t.counterpartyName,
      kontoId: a.id,
      konto: a.name,
      purpose: a.purpose,
    })
    .from(belegUmsatz)
    .innerJoin(t, eq(t.id, belegUmsatz.transactionId))
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(eq(belegUmsatz.documentId, documentId));
  if (!zeile || zeile.open !== zeile.amount) return null;
  const { open: _open, purpose, ...umsatz } = zeile;
  return { ...umsatz, privat: purpose === "privat" };
}

const tageNach = (von: string, bis: string) => Math.round((Date.parse(`${bis}T00:00:00Z`) - Date.parse(`${von}T00:00:00Z`)) / 86_400_000);

export async function mitHochgeladenem(eingaben: Pick<BelegEingaben, "id" | "gross" | "documentDate">, umsaetze: Umsaetze): Promise<MitHochgeladenem> {
  const umsatz = await umsatzZumHochgeladenen(eingaben.id);
  if (!umsatz) return { ...umsaetze, andererBetrag: null };
  const gebuehren = await offeneGebuehren(umsatz.id);
  const alle = gebuehren?.summe === documentOpen(eingaben.gross, 0) ? { ...umsatz, amount: gebuehren.summe } : null;
  if (!alle && umsatz.amount !== documentOpen(eingaben.gross, 0)) return { ...umsaetze, andererBetrag: umsatz };
  const grund = alle ? `alle offenen Gebühren aus ${gebuehren!.monat}` : "für diesen Umsatz hochgeladen";
  const erster = { umsatz: alle ?? umsatz, tage: tageNach(eingaben.documentDate, umsatz.bookingDate), gruende: [grund], nurBetrag: false };
  return { ...umsaetze, treffer: [erster, ...umsaetze.treffer.filter((t) => t.umsatz.id !== umsatz.id)], andererBetrag: null };
}
