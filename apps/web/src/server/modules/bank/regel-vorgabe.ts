import { buchungsregelGiltFuerKonto, buchungsregelTrifft, type RegelArt } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { ladeBuchungsregeln } from "./buchungsregeln.ts";
import { eigeneRegeln, type RegelInput } from "./eigene-regeln.ts";
import type { transactionDetail } from "./transaction-detail.ts";

/*
 * Aus einem Umsatz eine Regel machen: Name und Buchung stehen schon da. Angeboten wird das, wenn dieselbe Gegenpartei zum
 * dritten Mal gleich gebucht ist und noch keine Regel sie trifft, auch keine aus den Einstellungen (buchungsregeln.ts).
 */

const ANGEBOT_AB = 3;

type Detail = NonNullable<Awaited<ReturnType<typeof transactionDetail>>>;
type Buchung = Pick<RegelInput, "art" | "kategorie" | "steuersatz" | "ownAccountId">;

const ARTEN: readonly string[] = ["kategorie", "gebuehren", "zinsertrag", "privat"] satisfies RegelArt[];

/** Wie der Umsatz gebucht ist, wenn es dafür eine Regel geben kann: ganz und in einem Stück */
function buchungVon({ transaction, allocations }: Pick<Detail, "transaction" | "allocations">): Buchung | null {
  const geltende = allocations.filter((a) => !a.reversed && !a.reversesId);
  const [einzige] = geltende;
  if (!einzige || geltende.length !== 1 || einzige.amount !== transaction.amount || !ARTEN.includes(einzige.kind)) return null;
  return { art: einzige.kind as RegelArt, kategorie: einzige.category, steuersatz: einzige.taxRate, ownAccountId: einzige.ownAccountId };
}

/** Vorbelegung einer neuen Regel aus einem Umsatz */
export function regelVorgabe(detail: Pick<Detail, "transaction" | "allocations">) {
  const { counterpartyName, purpose, amount } = detail.transaction;
  // Mit Komma getrennt stehen mehrere Namen; eins im Namen selbst trennte ihn
  const gegenpartei = counterpartyName.replaceAll(",", " ").replace(/\s+/g, " ").trim();
  return {
    name: gegenpartei.slice(0, 100) || "Neue Regel",
    richtung: amount > 0 ? ("eingang" as const) : ("ausgang" as const),
    gegenpartei,
    zweck: gegenpartei ? "" : purpose.replaceAll(",", " ").replace(/\s+/g, " ").trim().slice(0, 200),
    buchung: buchungVon(detail),
  };
}

/** Wie oft diese Gegenpartei schon so gebucht ist; null, wenn es nichts anzubieten gibt */
export async function regelAngebot(detail: Detail): Promise<{ anzahl: number } | null> {
  const buchung = buchungVon(detail);
  const { transaction } = detail;
  const name = transaction.counterpartyName.trim().toLowerCase();
  if (!buchung || !name || transaction.open !== 0) return null;
  if ((await eigeneRegeln())(transaction, undefined)) return null;
  const buchungsregeln = await ladeBuchungsregeln();
  if (buchungsregeln.some((regel) => buchungsregelGiltFuerKonto(regel, transaction.bankAccountId) && buchungsregelTrifft(transaction, regel))) return null;
  const a = schema.allocations;
  const t = schema.bankTransactions;
  const [zeile] = await db
    .select({ anzahl: sql<number>`count(distinct ${t.id})::int` })
    .from(a)
    .innerJoin(t, eq(t.id, a.transactionId))
    .where(
      and(
        sql`lower(btrim(${t.counterpartyName})) = ${name}`,
        sql`sign(${t.amount}) = ${Math.sign(transaction.amount)}`,
        eq(a.amount, t.amount),
        sql`${a.kind} = ${buchung.art}`,
        sql`${a.category} is not distinct from ${buchung.kategorie}`,
        sql`${a.taxRate} is not distinct from ${buchung.steuersatz}`,
        sql`${a.ownAccountId} is not distinct from ${buchung.ownAccountId}::uuid`,
        isNull(a.reversesId),
        // Nach einer Regel gebucht, zählt nicht als Gewohnheit (#4497)
        sql`${a.fromRule} is not true`,
        sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
      ),
    );
  const anzahl = zeile?.anzahl ?? 0;
  return anzahl >= ANGEBOT_AB ? { anzahl } : null;
}
