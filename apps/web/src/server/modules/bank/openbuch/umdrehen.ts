import type { Cents } from "@haben/core";
import {
  type ImportMovement,
  type KartenBuchung,
  knownMovement,
  type ParsedStatement,
  type ParsedTransaction,
  umsatzArt,
  withDedupHashes,
} from "@haben/import";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bankDuplicateConfirmedSql, bankNeutralizedSql, bankOhneAuszugSql, bankOpenAmountSql, bankPrivateMarkedSql } from "../../../db/bank-open.ts";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../../db/in-bloecken.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { belegUmsatz } from "../../../db/openbuch/bankabgleich.ts";
import { anbieterBelege, geltenderUmsatzSql, kartenGedreht } from "../../../db/openbuch/karten.ts";
import { sha256Of } from "../../../storage.ts";
import { freeHash } from "../import-batch-plan.ts";
import { lockTransactions } from "../payment-booking.ts";
import { insertStatement } from "../statement-import.ts";

/*
 * Abgerufene Umsätze umdrehen, wenn eine Antwort zu ihrer Richtung falsch war. Übernommene Umsätze sind unveränderlich: Wie bei der
 * Rücknahme eines Imports bekommt jeder am selben Tag eine Gegenzeile und ist mit ihr verrechnet. An seine Stelle tritt ein Umsatz in
 * der richtigen Richtung. Der nächste Abruf kennt ihn, weil er als geklärter Konflikt zur Bewegung steht (import-konflikt.ts).
 */

const t = schema.bankTransactions;
const m = schema.importMovements;

/** Ein Umsatz, dessen Zuordnung oder Verrechnung zuerst aufgehoben werden muss */
export interface Hindernis {
  transactionId: string;
  tag: string;
  name: string;
  betrag: Cents;
  grund: string;
}

export type NeueRichtung = { betrag: Cents } & ReturnType<KartenBuchung["als"]>;
export type Umgedreht = { tag: string; bisher: Cents; jetzt: Cents }[];

/** Was einem Umsatz im Weg steht; null, wenn er frei ist */
const hindernisSql = sql<string | null>`case
  when ${bankDuplicateConfirmedSql} or exists (select 1 from bank_duplicate_reviews d where d.original_transaction_id = ${t}.id and haben_bank_duplicate(d.transaction_id))
    then 'als Dublette bestätigt'
  when ${bankNeutralizedSql} then 'verrechnet'
  when ${bankOpenAmountSql} <> ${t.amount} then 'zugeordnet'
  when ${bankPrivateMarkedSql} then 'als privat gekennzeichnet'
  when not (${bankOhneAuszugSql}) then 'auf einem Kontoauszug'
end`;

async function betroffene(tx: Tx, quelle: { provider: string; externalAccountId: string }, ids: readonly string[]) {
  const s = schema.importSources;
  return inBloecken(ids, (block) =>
    tx
      .select({ bewegung: m, umsatz: t, hindernis: hindernisSql })
      .from(m)
      .innerJoin(s, eq(s.id, m.sourceId))
      .innerJoin(t, sql`${t.id} = ${geltenderUmsatzSql}`)
      .where(and(eq(s.provider, quelle.provider), eq(s.externalAccountId, quelle.externalAccountId), eq(m.component, "main"), inArray(m.sourceEventId, block))),
  );
}
type Betroffen = Awaited<ReturnType<typeof betroffene>>[number];

/**
 * Dreht die Umsätze zu diesen Buchungen um, alle oder keinen; was schon so im Konto steht, bleibt. Der Aufrufer hat das Konto gesperrt.
 * Steht etwas im Weg, ändert sich nichts und das Ergebnis nennt jeden betroffenen Umsatz
 */
export async function dreheUmsaetze(
  tx: Tx,
  actor: string,
  quelle: { provider: string; externalAccountId: string },
  neu: ReadonlyMap<string, NeueRichtung>,
): Promise<{ hindernisse: Hindernis[] } | { umgedreht: Umgedreht }> {
  const anders = ({ bewegung, umsatz }: Betroffen) => neu.get(bewegung.sourceEventId)!.betrag !== umsatz.amount;
  const vorab = (await betroffene(tx, quelle, [...neu.keys()])).filter(anders);
  if (vorab.length === 0) return { umgedreht: [] };
  await lockTransactions(
    tx,
    vorab.map((b) => b.umsatz.id),
  );
  const liste = (
    await betroffene(
      tx,
      quelle,
      vorab.map((b) => b.bewegung.sourceEventId),
    )
  ).filter(anders);
  const hindernisse = liste.flatMap(({ umsatz: u, hindernis }) =>
    hindernis ? [{ transactionId: u.id, tag: u.bookingDate, name: u.counterpartyName, betrag: u.amount, grund: hindernis }] : [],
  );
  if (hindernisse.length > 0) return { hindernisse: hindernisse.toSorted((a, b) => a.tag.localeCompare(b.tag)) };
  await gegenzeilen(tx, actor, liste);
  await neueUmsaetze(tx, actor, quelle, liste, neu);
  return {
    umgedreht: liste.map(({ bewegung, umsatz }) => ({ tag: umsatz.bookingDate, bisher: umsatz.amount, jetzt: neu.get(bewegung.sourceEventId)!.betrag })),
  };
}

const zeitraum = (liste: readonly Betroffen[]) => {
  const tage = liste.map((b) => b.umsatz.bookingDate).sort();
  return { periodFrom: tage[0]!, periodTo: tage.at(-1)! };
};
const pruefwert = (art: string) => sha256Of(new TextEncoder().encode(`${art}:${crypto.randomUUID()}`));

async function gegenzeilen(tx: Tx, actor: string, liste: readonly Betroffen[]) {
  const i = schema.bankImports;
  const [gegen] = await tx
    .insert(i)
    .values({
      ...{ bankAccountId: liste[0]!.umsatz.bankAccountId, filename: "Richtung geändert: Gegenzeilen", sha256: pruefwert("ruecknahme") },
      ...{ format: "ruecknahme", ...zeitraum(liste), added: liste.length, skipped: 0 },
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
      const note = "Richtung geändert: Die Antwort zur Richtung der Beträge war eine andere.";
      await tx
        .insert(schema.bankNeutralizations)
        .values(paare.map(({ umsatz, id }) => ({ transactionId: umsatz.id, counterTransactionId: id, note, createdBy: actor })));
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
}

async function neueUmsaetze(
  tx: Tx,
  actor: string,
  quelle: { provider: string; externalAccountId: string },
  liste: readonly Betroffen[],
  neu: ReadonlyMap<string, NeueRichtung>,
) {
  const kontoId = liste[0]!.umsatz.bankAccountId;
  const taken = new Set<string>();
  const zeilen: { bewegung: Betroffen["bewegung"]; bisher: string; kind: ImportMovement["kind"]; zeile: ParsedTransaction & { dedupHash: string } }[] = [];
  for (const [index, { bewegung, umsatz: u }] of liste.entries()) {
    const { betrag, kind, text } = neu.get(bewegung.sourceEventId)!;
    const [roh] = withDedupHashes([
      {
        ...{
          bookingDate: u.bookingDate,
          amount: betrag,
          currency: u.currency,
          counterpartyName: u.counterpartyName,
          purpose: text,
          type: umsatzArt(kind),
          index,
        },
        ...(u.valueDate ? { valueDate: u.valueDate } : {}),
        ...(u.bankReference ? { bankReference: u.bankReference } : {}),
      },
    ]);
    const dedupHash = await freeHash(tx, kontoId, roh!, taken);
    taken.add(dedupHash);
    zeilen.push({ bewegung, bisher: u.id, kind, zeile: { ...roh!, dedupHash } });
  }
  const statement: ParsedStatement = {
    format: `${quelle.provider as "pleo" | "pliant"}-api`,
    currency: "EUR",
    ...zeitraum(liste),
    transactions: [],
    warnings: [],
  };
  const source = { filename: "Richtung geändert", sha256: pruefwert("gedreht") };
  const { importId, transactionIds } = await insertStatement(
    tx,
    kontoId,
    statement,
    source,
    zeilen.map((z) => z.zeile),
    0,
  );
  await inBloecken(
    zeilen,
    async (block) => {
      await tx
        .insert(kartenGedreht)
        .values(block.map((z) => ({ transactionId: transactionIds.get(z.zeile.dedupHash)!, movementId: z.bewegung.id, createdBy: actor })));
      await alsGeklaert(tx, actor, importId, transactionIds, block);
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
  await belegeMitnehmen(
    tx,
    quelle.provider,
    zeilen.map((z) => ({ buchungId: z.bewegung.sourceEventId, bisher: z.bisher, neu: transactionIds.get(z.zeile.dedupHash)!, betrag: z.zeile.amount })),
  );
}

/** Der neue Kern steht als geklärter Konflikt zur Bewegung; einen, den es schon gab, kennt der Abruf bereits */
async function alsGeklaert(
  tx: Tx,
  actor: string,
  importId: string,
  transactionIds: ReadonlyMap<string, string>,
  zeilen: readonly { bewegung: Betroffen["bewegung"]; kind: ImportMovement["kind"]; zeile: ParsedTransaction & { dedupHash: string } }[],
) {
  const c = schema.importConflicts;
  const fremd = zeilen.filter(({ bewegung, kind, zeile }) => bewegung.amount !== zeile.amount || bewegung.kind !== kind);
  if (fremd.length === 0) return;
  const neue = await tx
    .insert(c)
    .values(
      fremd.map(({ bewegung: b, kind, zeile }) => {
        const { bookingDate, amount, currency, counterpartyName, purpose } = zeile;
        const kern: ImportMovement = {
          ...{ sourceEventId: b.sourceEventId, component: "main", kind, bookingDate, amount, currency, counterpartyName, purpose },
          references: b.refs ?? {},
        };
        return { movementId: b.id, kind, bookingDate, amount, currency, details: knownMovement(kern).details, transaction: zeile, bankImportId: importId };
      }),
    )
    .onConflictDoNothing()
    .returning({ id: c.id, movementId: c.movementId });
  const umsatzZu = new Map(fremd.map((z) => [z.bewegung.id, transactionIds.get(z.zeile.dedupHash)!]));
  if (neue.length > 0)
    await tx
      .insert(schema.importResolutions)
      .values(neue.map((k) => ({ conflictId: k.id, decision: "add" as const, transactionId: umsatzZu.get(k.movementId)!, createdBy: actor })));
}

/** Ein noch nicht gebuchter Beleg des Anbieters hängt danach am neuen Umsatz, wenn der eine Ausgabe ist */
async function belegeMitnehmen(tx: Tx, anbieter: string, zeilen: readonly { buchungId: string; bisher: string; neu: string; betrag: Cents }[]) {
  await inBloecken(zeilen, async (block) => {
    const buchungen = block.map((z) => z.buchungId);
    const belege = await tx
      .select({ documentId: anbieterBelege.documentId, buchungId: anbieterBelege.buchungId })
      .from(anbieterBelege)
      .innerJoin(schema.documents, and(eq(schema.documents.id, anbieterBelege.documentId), eq(schema.documents.status, "neu")))
      .where(and(eq(anbieterBelege.anbieter, anbieter), inArray(anbieterBelege.buchungId, buchungen)));
    const bisherige = block.map((z) => z.bisher);
    const vonHand = await tx
      .delete(belegUmsatz)
      .where(inArray(belegUmsatz.transactionId, bisherige))
      .returning({ documentId: belegUmsatz.documentId, transactionId: belegUmsatz.transactionId });
    const ziele = new Map<string, string>();
    for (const z of block.filter((b) => b.betrag < 0)) {
      for (const b of belege) if (b.buchungId === z.buchungId) ziele.set(b.documentId!, z.neu);
      for (const b of vonHand) if (b.transactionId === z.bisher) ziele.set(b.documentId, z.neu);
    }
    if (ziele.size > 0)
      await tx
        .insert(belegUmsatz)
        .values([...ziele].map(([documentId, transactionId]) => ({ documentId, transactionId })))
        .onConflictDoNothing();
    return [];
  });
}
