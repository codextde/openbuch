import { addDays, bekannteIbans, belegeMitAnderemBetrag, type Cents, documentOpen, PREIS_MAX_TAGE } from "@haben/core";
import { and, between, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { bankDuplicateProposalEligibleSql, bankOpenAmountSql } from "../../../db/bank-open.ts";
import { documentNotCancelled } from "../../../db/document-cancelled.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { documentPayments } from "../settled-amounts.ts";

export interface AndereAbbuchung {
  am: string;
  betrag: Cents;
}

/** So viele Termine zurück sucht OpenBuch die letzte Abbuchung; davor sagt sie nichts mehr über den Preis von heute */
const TERMINE = 3;

/**
 * Ob für die letzten Belege eines Dauerbelegs etwas anderes abgebucht wurde, als er vorsieht (BE-138): Dann bucht OpenBuch den
 * nächsten nicht von allein. Es zählt die jüngste Abbuchung. Eine zugeordnete ist in Ordnung, wenn Beleg und Umsatz ganz
 * erledigt sind; eine offene erkennt dieselbe Regel wie der Hinweis im Bankabgleich (belegeMitAnderemBetrag). null: alles passt,
 * oder die Bank weiß noch nichts.
 */
export async function andereAbbuchung(tx: Tx, dauerbelegId: string, betrag: Cents): Promise<AndereAbbuchung | null> {
  const d = schema.documents;
  const belege = await tx
    .select({ id: d.id, datum: d.documentDate, gross: d.gross, iban: schema.contacts.iban, bankverbindungen: schema.contacts.bankverbindungen })
    .from(d)
    .leftJoin(schema.contacts, eq(schema.contacts.id, d.supplierContactId))
    .where(and(eq(d.recurringDocumentId, dauerbelegId), eq(d.status, "gebucht"), eq(d.payment, "bank"), documentNotCancelled()))
    .orderBy(desc(d.documentDate))
    .limit(TERMINE);
  const bezahlt = await documentPayments(
    belege.map((b) => b.id),
    tx,
  );
  for (const beleg of belege) {
    const umsatz = (await zugeordnet(tx, beleg.id)) ?? (await offenerUmsatz(tx, dauerbelegId, beleg));
    if (!umsatz) continue;
    const erledigt = documentOpen(beleg.gross, bezahlt.get(beleg.id) ?? 0) === 0 && umsatz.rest === 0;
    return erledigt || umsatz.betrag === betrag ? null : { am: umsatz.am, betrag: umsatz.betrag };
  }
  return null;
}

interface Umsatz extends AndereAbbuchung {
  /** Noch nicht zugeordneter Teil */
  rest: Cents;
}

async function zugeordnet(tx: Tx, documentId: string): Promise<Umsatz | null> {
  const { allocations: a, bankTransactions: t } = schema;
  const anteile = await tx
    .select({ id: a.transactionId, summe: sql<number>`sum(${a.amount})::int` })
    .from(a)
    .where(eq(a.documentId, documentId))
    .groupBy(a.transactionId)
    .having(sql`sum(${a.amount}) <> 0`);
  if (anteile.length === 0) return null;
  const umsaetze = await tx
    .select({ am: t.bookingDate, rest: bankOpenAmountSql.mapWith(Number) })
    .from(t)
    .where(
      inArray(
        t.id,
        anteile.map((z) => z.id),
      ),
    )
    .orderBy(desc(t.bookingDate));
  const rest = umsaetze.reduce((s, u) => s + u.rest, 0);
  return { am: umsaetze[0]!.am, betrag: Math.abs(anteile.reduce((s, z) => s + z.summe, 0) + rest), rest };
}

async function offenerUmsatz(
  tx: Tx,
  dauerbelegId: string,
  beleg: { datum: string | null; gross: Cents; iban: string | null; bankverbindungen: (typeof schema.contacts.$inferSelect)["bankverbindungen"] | null },
): Promise<Umsatz | null> {
  const partyIbans = bekannteIbans(beleg);
  if (!beleg.datum || partyIbans.length === 0) return null;
  const { amount, bookingDate, counterpartyIban, id } = schema.bankTransactions;
  const offen = await tx
    .select({ amount, bookingDate, counterpartyIban })
    .from(schema.bankTransactions)
    .where(
      and(
        lt(amount, 0),
        between(bookingDate, addDays(beleg.datum, -PREIS_MAX_TAGE), addDays(beleg.datum, PREIS_MAX_TAGE)),
        eq(bankOpenAmountSql, amount),
        bankDuplicateProposalEligibleSql,
      ),
    )
    .orderBy(desc(bookingDate), id);
  const item = { date: beleg.datum, open: documentOpen(beleg.gross, 0), partyIbans };
  const treffer = offen.find((u) => belegeMitAnderemBetrag(u, [{ dauerbelegId, item }]).length > 0);
  return treffer ? { am: treffer.bookingDate, betrag: Math.abs(treffer.amount), rest: treffer.amount } : null;
}
