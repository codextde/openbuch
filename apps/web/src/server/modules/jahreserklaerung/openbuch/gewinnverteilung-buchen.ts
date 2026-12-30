import { formatEuro, type PostingLine, reverseManualPosting, verteilungsbuchung } from "@haben/core";
import { asc, eq, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { profitDistributions } from "../../../db/openbuch/gesellschafter.ts";
import { UserError } from "../../../errors.ts";
import { formatDate } from "../../../../lib/format.ts";
import { jahrText } from "../../../../lib/jahre.ts";
import { post } from "../../buchhaltung/index.ts";
import { wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { verteilung, verteilungsbuchungen } from "./gewinnverteilung.ts";
import { bilanzierendeGesellschaft } from "./kapital.ts";

/** Nimmt gebuchte Verteilungen des Jahres mit Gegenbuchungen am selben Tag zurück */
async function zuruecknehmen(tx: Tx, year: number): Promise<number> {
  const company = await bilanzierendeGesellschaft(tx, year);
  const buchungen = await verteilungsbuchungen(year, tx);
  const l = schema.journalLines;
  for (const b of buchungen) {
    const zeilen = await tx.select({ account: l.account, debit: l.debit, credit: l.credit }).from(l).where(eq(l.entryId, b.id)).orderBy(asc(l.id));
    const lines: PostingLine[] = zeilen.map((z) => ({ ...z, taxCode: null }));
    await post(tx, company, {
      date: b.date,
      description: `Storno: ${b.description}`,
      sourceType: "manuell",
      sourceId: b.sourceId,
      reversesId: b.id,
      lines: reverseManualPosting(lines),
    });
  }
  return buchungen.length;
}

/**
 * Bucht die Verteilung am letzten Tag des Wirtschaftsjahres, je Gesellschafter eine Buchung (§ 120 Abs. 2 HGB). Eine frühere
 * wird vorher zurückgenommen, so lässt sie sich nach einer Korrektur im Jahr einfach neu buchen.
 */
export async function verteilungBuchen(actor: string, year: number, today: string): Promise<void> {
  await withActor(actor, async (tx) => {
    // Dieselbe Sperre wie Buchungen: Das Ergebnis darf sich zwischen Rechnen und Buchen nicht ändern
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const company = await bilanzierendeGesellschaft(tx, year);
    await zuruecknehmen(tx, year);
    const v = await verteilung(year, tx);
    if (v.jahr.bis > today) throw new UserError(`Das Jahr endet erst am ${formatDate(v.jahr.bis)}. Danach steht das Ergebnis fest.`);
    if (v.ergebnis === 0) throw new UserError("Das Jahr hat weder Gewinn noch Verlust. Es gibt nichts zu verteilen.");
    // Ein Verlust füllt das Verlustkonto, bevor spätere Gewinne es auffüllen: Die Jahre müssen der Reihe nach kommen
    if (v.fruehereOffen !== 0)
      throw new UserError(
        `Aus früheren Jahren sind ${formatEuro(Math.abs(v.fruehereOffen))} ${v.fruehereOffen > 0 ? "Gewinn" : "Verlust"} noch nicht verteilt. Buche zuerst deren Verteilung.`,
      );
    if (v.quelle === "offen") throw new UserError(`Der Kreis der Gesellschafter hat sich geändert. Trag die Anteile für ${year} ein.`);
    if (v.gewichtSumme === 0) throw new UserError("Trag zuerst die Gesellschafter und ihre Anteile ein.");
    // Der angewandte Schlüssel steht danach fest an der Buchung, auch wenn später ein Gesellschafter oder eine Einlage dazukommt
    const schluessel = { quelle: v.quelle, gewichte: v.rows.map((r): [number, number] => [r.number, r.gewicht]) };
    const [satz] = await tx
      .insert(profitDistributions)
      .values({ year, netIncome: v.ergebnis, figures: { regel: v.vertrag.regel, anteile: v.rows.map((r) => r.anteil), schluessel }, createdBy: actor })
      .returning({ id: profitDistributions.id });
    const name = jahrText(year, wirtschaftsjahrEinstellung(company));
    for (const r of v.rows.filter((x) => Object.keys(x.anteil.arten).length > 0))
      await post(tx, company, {
        date: v.jahr.bis,
        description: `${v.ergebnis >= 0 ? "Gewinnanteil" : "Verlustanteil"} ${name} ${r.name}`,
        sourceType: "manuell",
        sourceId: satz!.id,
        gbrPartnerNumber: r.number,
        lines: verteilungsbuchung(company.kontenrahmen, r.rolle, r.anteil, r.ziele),
      });
  });
}

export async function verteilungZuruecknehmen(actor: string, year: number): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.execute(sql`select haben_lock_audit_chain()`);
    if ((await zuruecknehmen(tx, year)) === 0) throw new UserError("Für dieses Jahr ist keine Verteilung gebucht.");
  });
}
