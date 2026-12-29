import { type Cents, documentOpen, type OpenItem, ordnePosten, passtZurSuche, suchworte, suggestMatches } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { ustvaOpenItems } from "../umsatzsteuer/index.ts";
import { bankOpenAmountSql } from "../../db/bank-open.ts";
import { openItems } from "./offene-posten.ts";

/*
 * Auswahl offener Posten für einen Umsatz: gesucht und geordnet wird auf dem Server, damit auch Tausende offene Posten die
 * Seite nicht bremsen. Der Browser bekommt die besten Treffer und ihre Gesamtzahl.
 */

/** So viele Posten zeigt die Auswahl; die Suche findet auch die übrigen */
export const POSTEN_TREFFER = 30;
/** Ab hier schickt die Bankseite nur noch die besten Posten für die Auswahlfelder einer Aufteilung mit */
const POSTEN_IM_DETAIL = 200;

type UmsatzZurSuche = Parameters<typeof suggestMatches>[0] & { open: Cents };

/** Rechnungsbetrag bzw. Belegbetrag je Posten mit dem Vorzeichen der Zahlung */
async function gesamtbetraege(items: readonly OpenItem[]): Promise<Map<string, Cents>> {
  const ids = (type: OpenItem["type"]) => items.filter((item) => item.type === type).map((item) => item.id);
  const [rechnungen, belege] = [ids("invoice"), ids("document")];
  const { invoices: i, documents: d } = schema;
  const [r, b] = await Promise.all([
    rechnungen.length > 0 ? db.select({ id: i.id, gross: i.gross }).from(i).where(inArray(i.id, rechnungen)) : [],
    belege.length > 0 ? db.select({ id: d.id, gross: d.gross }).from(d).where(inArray(d.id, belege)) : [],
  ]);
  return new Map([...r.map((z) => [z.id, z.gross] as const), ...b.map((z) => [z.id, documentOpen(z.gross, 0)] as const)]);
}

/** Die besten Treffer unter `items` für den offenen Teil des Umsatzes, dazu wie viele insgesamt passen */
export async function sucheInPosten(umsatz: UmsatzZurSuche, items: readonly OpenItem[], suche: string) {
  const gesamt = await gesamtbetraege(items);
  const worte = suchworte(suche);
  const passende = items.map((item) => ({ ...item, gesamt: gesamt.get(item.id) ?? null })).filter((item) => passtZurSuche(item, worte));
  const tx = { ...umsatz, amount: umsatz.open };
  const geordnet = ordnePosten(tx, passende, suggestMatches(tx, passende, passende.length));
  return { treffer: geordnet.slice(0, POSTEN_TREFFER), gesamt: geordnet.length };
}

export type Postentreffer = Awaited<ReturnType<typeof sucheInPosten>>["treffer"][number];

const OHNE_TREFFER: Awaited<ReturnType<typeof sucheInPosten>> = { treffer: [], gesamt: 0 };

/** Offene Rechnungen, Belege und Voranmeldungen zu einem Umsatz, nach `suche` gefiltert, der beste zuerst */
export async function suchePosten(transactionId: string, suche: string) {
  const t = schema.bankTransactions;
  const [umsatz] = await db
    .select({
      bookingDate: t.bookingDate,
      amount: t.amount,
      counterpartyName: t.counterpartyName,
      counterpartyIban: t.counterpartyIban,
      purpose: t.purpose,
      bankReference: t.bankReference,
      endToEndId: t.endToEndId,
      open: bankOpenAmountSql.mapWith(Number),
    })
    .from(t)
    .where(eq(t.id, transactionId));
  if (!umsatz || umsatz.open === 0) return OHNE_TREFFER;
  const [posten, voranmeldungen] = await Promise.all([openItems(), ustvaOpenItems()]);
  return sucheInPosten(umsatz, [...posten, ...voranmeldungen], suche);
}

type MitPosten = { transaction: UmsatzZurSuche; candidates: OpenItem[]; splitCandidates: OpenItem[]; suggestions: { item: OpenItem }[] };

/**
 * Die erste Seite der Auswahl zum geladenen Umsatz. Bei sehr vielen offenen Posten bleiben in `candidates` und `splitCandidates`
 * nur die besten, dazu alle vorgeschlagenen; jeden anderen holt die Suche.
 */
export async function mitPostenauswahl<T extends MitPosten>(detail: T) {
  if (detail.transaction.open === 0) return { ...detail, posten: OHNE_TREFFER };
  const posten = await sucheInPosten(detail.transaction, detail.splitCandidates, "");
  if (detail.splitCandidates.length <= POSTEN_IM_DETAIL) return { ...detail, posten };
  const tx = { ...detail.transaction, amount: detail.transaction.open };
  const vorgeschlagen = new Set(detail.suggestions.map(({ item }) => item.id));
  const beste = new Set(
    ordnePosten(tx, detail.splitCandidates, [])
      .slice(0, POSTEN_IM_DETAIL)
      .map((item) => item.id),
  );
  const behalten = (item: OpenItem) => beste.has(item.id) || vorgeschlagen.has(item.id) || posten.treffer.some((t) => t.id === item.id);
  return { ...detail, posten, candidates: detail.candidates.filter(behalten), splitCandidates: detail.splitCandidates.filter(behalten) };
}
