import type { Cents } from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bankDuplicateConfirmedSql, bankNeutralizedSql, bankOhneAuszugSql, bankOpenAmountSql, bankPrivateMarkedSql } from "../../../db/bank-open.ts";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../../db/in-bloecken.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { sha256Of } from "../../../storage.ts";
import { BankError } from "../bank-error.ts";
import { lockTransactions } from "../payment-booking.ts";

/*
 * Einzelne abgerufene Umsätze zurücknehmen, damit der Abruf sie neu lesen kann. Übernommene Umsätze sind unveränderlich: Wie bei der
 * Rücknahme eines Imports bekommt jeder am selben Tag eine Gegenzeile und ist mit ihr verrechnet.
 */

const t = schema.bankTransactions;
const m = schema.importMovements;

interface Quelle {
  provider: string;
  externalAccountId: string;
}

/** Ein Umsatz, dessen Zuordnung oder Verrechnung zuerst aufgehoben werden muss */
export interface Hindernis {
  transactionId: string;
  tag: string;
  name: string;
  betrag: Cents;
  grund: string;
}

/** Was einem Umsatz im Weg steht; null, wenn er unberührt ist */
const hindernisSql = sql<string | null>`case
  when ${bankDuplicateConfirmedSql} or exists (select 1 from bank_duplicate_reviews d where d.original_transaction_id = ${t}.id and haben_bank_duplicate(d.transaction_id))
    then 'als Dublette bestätigt'
  when ${bankNeutralizedSql} then 'verrechnet'
  when ${bankOpenAmountSql} <> ${t.amount} then 'zugeordnet'
  when ${bankPrivateMarkedSql} then 'als privat gekennzeichnet'
  when not (${bankOhneAuszugSql}) then 'auf einem Kontoauszug'
end`;

const betroffene = (q: Pick<Tx, "select">, { provider, externalAccountId }: Quelle, ereignisse: readonly string[]) => {
  const s = schema.importSources;
  return inBloecken(ereignisse, (block) =>
    q
      .select({ umsatz: t, hindernis: hindernisSql })
      .from(m)
      .innerJoin(s, eq(s.id, m.sourceId))
      .innerJoin(t, eq(t.id, m.transactionId))
      .where(and(eq(s.provider, provider), eq(s.externalAccountId, externalAccountId), inArray(m.sourceEventId, block))),
  );
};

const imWeg = (liste: Awaited<ReturnType<typeof betroffene>>): Hindernis[] =>
  liste
    .flatMap(({ umsatz: u, hindernis }) =>
      hindernis ? [{ transactionId: u.id, tag: u.bookingDate, name: u.counterpartyName, betrag: u.amount, grund: hindernis }] : [],
    )
    .toSorted((a, b) => a.tag.localeCompare(b.tag));

/** Welche Umsätze zu diesen Bewegungen sich nicht zurücknehmen lassen, und warum */
export const abrufHindernisse = async (q: Pick<Tx, "select">, quelle: Quelle, ereignisse: readonly string[]): Promise<Hindernis[]> =>
  imWeg(await betroffene(q, quelle, ereignisse));

const PRUEFWERT = () => sha256Of(new TextEncoder().encode(`ruecknahme:${crypto.randomUUID()}`));

/** Nimmt alle Umsätze zu diesen Bewegungen zurück. Der Aufrufer hat das Konto gesperrt und `abrufHindernisse` geprüft */
export async function nimmAbrufZurueck(tx: Tx, actor: string, quelle: Quelle, ereignisse: readonly string[]): Promise<void> {
  const vorab = await betroffene(tx, quelle, ereignisse);
  if (vorab.length === 0) return;
  await lockTransactions(
    tx,
    vorab.map((b) => b.umsatz.id),
  );
  const liste = await betroffene(tx, quelle, ereignisse);
  if (imWeg(liste).length > 0) throw new BankError("Während des Abrufs wurde ein Umsatz zugeordnet, den er neu lesen wollte; übernommen ist nichts.");
  const tage = liste.map((b) => b.umsatz.bookingDate).sort();
  const i = schema.bankImports;
  const [gegen] = await tx
    .insert(i)
    .values({
      ...{ bankAccountId: liste[0]!.umsatz.bankAccountId, filename: "Neu gelesen: Gegenzeilen", sha256: PRUEFWERT() },
      ...{ format: "ruecknahme", periodFrom: tage[0]!, periodTo: tage.at(-1)!, added: liste.length, skipped: 0 },
    })
    .returning({ id: i.id });
  await inBloecken(
    liste,
    async (block) => {
      const paare = block.map(({ umsatz }) => ({ umsatz, id: crypto.randomUUID() }));
      await tx.insert(t).values(
        paare.map(({ umsatz: u, id }) => ({
          ...{ id, bankAccountId: u.bankAccountId, importId: gegen!.id, bookingDate: u.bookingDate, valueDate: u.valueDate, amount: 0 - u.amount },
          ...{ currency: u.currency, counterpartyName: u.counterpartyName, counterpartyIban: u.counterpartyIban },
          ...{ purpose: `Rücknahme: ${u.purpose}`.slice(0, 500), dedupHash: `ruecknahme:${u.id}` },
        })),
      );
      const note = "Zurückgenommen und neu gelesen: Die Entscheidung oder das Guthaben beim Anbieter ergab etwas anderes.";
      await tx
        .insert(schema.bankNeutralizations)
        .values(paare.map(({ umsatz, id }) => ({ transactionId: umsatz.id, counterTransactionId: id, note, createdBy: actor })));
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
}
