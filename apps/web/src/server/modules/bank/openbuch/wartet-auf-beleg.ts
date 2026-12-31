import { type Cents, compactIban, transactionHasReference } from "@haben/core";
import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { umsatzOhneBeleg } from "../../../db/openbuch/bankabgleich.ts";
import { UserError } from "../../../errors.ts";
import { today } from "../../../today.ts";

/*
 * Ist ein Beleg überwiesen, bevor er gebucht ist, kommt seine Abbuchung oft vor der Buchung. Solange wartet sie: Eine Regel oder
 * ein gelernter Vorschlag buchte die Ausgabe sonst ein zweites Mal, und der Beleg bliebe offen. Mit dem Buchen des Belegs ordnet
 * OpenBuch sie zu (auto-ueberweisungen.ts). Wer sie anders zuordnen will, entscheidet das ausdrücklich je Umsatz.
 */

export interface WartetAufBeleg {
  documentId: string;
  name: string;
  nummer: string;
}

type Abbuchung = Parameters<typeof transactionHasReference>[0] & {
  id: string;
  bankAccountId: string;
  bookingDate: string;
  amount: Cents;
  counterpartyIban: string | null;
};

/** Überweisungen ungebuchter Belege; ein neu erfasster Beleg steht für den stornierten, den er ersetzt */
async function ueberweisungenUngebuchter(q: Db | Tx) {
  const rows = await q.execute<
    Record<"referenz" | "betrag" | "iban" | "ausfuehrung" | "erzeugt_am" | "konto" | "document_id" | "name" | "nummer", string> & { ohne: boolean }
  >(sql`
    select p.end_to_end_id as referenz, p.betrag, p.iban, p.ausfuehrung, t.created_at as erzeugt_am, t.bank_account_id as konto,
           d.id as document_id, coalesce(nullif(btrim(d.supplier_name), ''), p.empfaenger) as name, d.invoice_number as nummer,
           coalesce((select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = p.end_to_end_id order by v.created_at desc limit 1), false)
             or exists (select 1 from bank_transactions x where x.bank_account_id = t.bank_account_id and x.amount < 0
                  and (x.end_to_end_id = p.end_to_end_id or position(p.end_to_end_id in x.purpose) > 0)) as ohne
      from documents d
      join openbuch_ueberweisung_posten p on p.document_id in (d.id, d.replaces_document_id)
      join sepa_transfers t on t.id = p.transfer_id
     where d.status <> 'gebucht' and d.abgelegt_am is null and d.payment = 'bank'`);
  return rows.map((r) => ({
    ...{ referenz: r.referenz, betrag: Number(r.betrag), iban: r.iban, kontoId: r.konto, ab: [r.ausfuehrung, today(new Date(r.erzeugt_am))].sort()[1]! },
    /** Nennt die Bank die Referenz nicht, genügen Konto, IBAN und Betrag, solange keine andere Abbuchung sie nennt */
    ohneReferenz: !r.ohne,
    beleg: { documentId: r.document_id, name: r.name, nummer: r.nummer },
  }));
}

/** Abbuchungen, die zu einem noch nicht gebuchten Beleg gehören; `freigegeben`: Jemand will sie trotzdem anders zuordnen */
export async function wartendeAbbuchungen(umsaetze: readonly Abbuchung[], q: Db | Tx = db): Promise<Map<string, WartetAufBeleg & { freigegeben: boolean }>> {
  const abgaenge = umsaetze.filter((u) => u.amount < 0);
  if (abgaenge.length === 0) return new Map();
  const ueberweisungen = await ueberweisungenUngebuchter(q);
  const treffer = abgaenge.flatMap((u) => {
    const iban = compactIban(u.counterpartyIban ?? "");
    const zu =
      ueberweisungen.find((p) => transactionHasReference(u, p.referenz)) ??
      ueberweisungen.find((p) => p.ohneReferenz && p.kontoId === u.bankAccountId && p.betrag === -u.amount && p.iban === iban && u.bookingDate >= p.ab);
    return zu ? [[u.id, zu.beleg] as const] : [];
  });
  if (treffer.length === 0) return new Map();
  const o = umsatzOhneBeleg;
  const freigegeben = await q
    .select({ transactionId: o.transactionId, documentId: o.documentId })
    .from(o)
    .where(
      inArray(
        o.transactionId,
        treffer.map(([id]) => id),
      ),
    );
  return new Map(
    treffer.map(([id, beleg]) => [id, { ...beleg, freigegeben: freigegeben.some((f) => f.transactionId === id && f.documentId === beleg.documentId) }]),
  );
}

const belegName = ({ name, nummer }: WartetAufBeleg) => `den Beleg ${nummer || "ohne Nummer"}${name ? ` von ${name}` : ""}`;

/** Vor jeder Zuordnung (settlement-store.ts), gleich auf welchem Weg sie kommt */
export async function pruefeWartetNicht(tx: Tx, transactionId: string): Promise<void> {
  const t = schema.bankTransactions;
  const [umsatz] = await tx.select().from(t).where(eq(t.id, transactionId));
  const beleg = umsatz && (await wartendeAbbuchungen([umsatz], tx)).get(transactionId);
  if (beleg && !beleg.freigegeben)
    throw new UserError(
      `Diese Abbuchung bezahlt ${belegName(beleg)}, der noch nicht gebucht ist. Buche den Beleg, dann ordnet OpenBuch sie ihm zu. Soll sie woandershin, wähle am Umsatz „Trotzdem anders zuordnen“.`,
    );
}

export const andersZuordnenSchema = z.object({ transactionId: z.uuid(), documentId: z.uuid() });

/** Gibt die Abbuchung für eine andere Zuordnung frei; ein zweiter Klick ändert nichts */
export async function andersZuordnen(actor: string, { transactionId, documentId }: z.output<typeof andersZuordnenSchema>): Promise<void> {
  await withActor(actor, async (tx) => {
    const t = schema.bankTransactions;
    const [umsatz] = await tx.select().from(t).where(eq(t.id, transactionId)).for("share");
    const beleg = umsatz && (await wartendeAbbuchungen([umsatz], tx)).get(transactionId);
    if (beleg?.documentId !== documentId) throw new UserError("Der Umsatz wartet nicht mehr auf diesen Beleg. Lade die Seite neu.");
    await tx.insert(umsatzOhneBeleg).values({ transactionId, documentId, createdBy: actor }).onConflictDoNothing();
  });
}
