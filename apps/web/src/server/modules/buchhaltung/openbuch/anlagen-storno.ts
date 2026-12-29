import { bilanziert, datumDeutsch, wirtschaftsjahrNummer } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { iabHerabsetzungen } from "../iab.ts";
import { postReversalOf } from "../gegenbuchung.ts";
import { periodReported } from "../gemeldet.ts";
import type { Books } from "../ledger.ts";
import { tripLogYears } from "../trip-log-postings.ts";
import { nachtragGilt } from "./anlagen-bestand.ts";

/*
 * Ein Beleg mit Anlagegut wird storniert (BE-121): Die Anlage bleibt mit ihrer gebuchten AfA als Zeile stehen, zählt aber
 * nirgends mehr (imBestand), und die AfA wird an ihrem Tag zurückgebucht. Das geht nur, solange kein Jahr, in dem die Anlage
 * zählte, abgeschlossen oder erklärt ist: Dort stünde sonst ein anderer Gewinn als gemeldet.
 */

const { assets: a, assetAdditions: n, assetDepreciations: d, journalEntries: e, journalLines: l } = schema;

const STATT_STORNO =
  "Scheidet das Gerät aus, trag in der Anlage seinen Abgang ein. War schon die Anschaffung falsch erfasst, klär die Berichtigung mit deiner Steuerberatung.";

/** Das erste Wirtschaftsjahr im Zeitraum, das abgeschlossen oder erklärt ist */
async function festesJahr(q: Db | Tx, von: number, bis: number): Promise<number | null> {
  const s = schema.annualSubmissions;
  const c = schema.yearClosings;
  const jahre = [
    ...(await q.select({ year: c.year }).from(c)),
    ...(await q
      .select({ year: s.year })
      .from(s)
      .where(and(inArray(s.kind, ["send", "vermerk"]), eq(s.ok, true)))),
  ].map((z) => z.year);
  return jahre.filter((year) => year >= von && year <= bis).sort((x, y) => x - y)[0] ?? null;
}

/** Buchungen der Anlage, die noch gelten: AfA, Privatnutzung */
function gueltigeBuchungen(q: Db | Tx, assetId: string) {
  const gegen = alias(e, "gegen");
  return q
    .select({ id: e.id, date: e.date })
    .from(e)
    .where(
      and(
        eq(e.sourceType, "asset"),
        eq(e.sourceId, assetId),
        isNull(e.reversesId),
        notExists(q.select({ eins: sql`1` }).from(gegen).where(eq(gegen.reversesId, e.id))),
      ),
    )
    .orderBy(asc(e.date), asc(e.createdAt));
}

/** Was gegen den Storno einer aus dem Beleg entstandenen Anlage spricht; null, wenn nichts */
async function anlageProblem(q: Db | Tx, asset: typeof a.$inferSelect, documentId: string): Promise<string | null> {
  const name = `„${asset.name}“`;
  if (asset.disposalDate)
    return `${name} hat einen Abgang am ${datumDeutsch(asset.disposalDate)}. Nimm ihn in der Anlage zurück, dann stornierst du den Beleg.`;
  if ((await iabHerabsetzungen([asset.id], q)).has(asset.id)) return `Zu ${name} gehört ein Investitionsabzugsbetrag. Nimm zuerst seine Zuordnung zurück.`;
  const [weitere] = await q
    .select({ id: n.id })
    .from(n)
    .where(and(eq(n.assetId, asset.id), ne(n.documentId, documentId), nachtragGilt))
    .limit(1);
  if (weitere) return `${name} hat nachträgliche Anschaffungskosten aus einem anderen Beleg. Storniere zuerst diesen.`;
  const [fahrtenbuch] = await tripLogYears(q, { assetId: asset.id });
  if (fahrtenbuch) return `Für ${name} ist ${fahrtenbuch} der Privatanteil nach dem Fahrtenbuch gebucht. Storniere ihn zuerst im Fahrtenbuch.`;
  const mitSteuer = await q
    .selectDistinct({ date: e.date })
    .from(e)
    .innerJoin(l, eq(l.entryId, e.id))
    .where(and(eq(e.sourceType, "asset"), eq(e.sourceId, asset.id), isNotNull(l.taxCode)));
  for (const { date } of mitSteuer)
    if (await periodReported(q, date))
      return `Die Privatnutzung von ${name} steht schon in einer abgegebenen Voranmeldung (${datumDeutsch(date)}). ${STATT_STORNO}`;
  return null;
}

/** Was an den Anlagen gegen einen Storno des Belegs zum Tag `date` spricht; leer = geht, auch ohne Anlage */
export async function anlagenStornoIssues(q: Db | Tx, documentId: string, date: string): Promise<string[]> {
  const neue = await q.select().from(a).where(eq(a.documentId, documentId));
  const nachtraege = await q
    .select({ name: a.name, assetId: a.id, date: n.date })
    .from(n)
    .innerJoin(a, eq(a.id, n.assetId))
    .where(eq(n.documentId, documentId));
  const tage = [...neue.map((x) => x.acquisitionDate), ...nachtraege.map((x) => x.date)].sort();
  const [erster] = tage;
  if (!erster) return [];
  const company = await loadCompany(q);
  const jahrVon = (tag: string) => wirtschaftsjahrNummer(tag, company.wirtschaftsjahrBeginn);
  const fest = await festesJahr(q, jahrVon(erster), Math.max(jahrVon(date), jahrVon(erster)));
  if (fest !== null)
    return [`Das Jahr ${fest} ist abgeschlossen oder schon erklärt, deshalb lässt sich der Beleg zum Anlagegut nicht mehr stornieren. ${STATT_STORNO}`];
  // In der Bilanz stünde die Anlage am Jahresende noch auf ihrem Konto, im Anlagenverzeichnis aber nicht mehr
  if ((bilanziert(company.rechtsform) || company.bilanzAbJahr !== null) && jahrVon(date) !== jahrVon(erster))
    return [
      `Der Zeitraum der Anschaffung ist schon gemeldet, der Storno fiele ins Jahr ${jahrVon(date)}. In der Bilanz ${jahrVon(erster)} stünde die Anlage dann ohne Gegenstück. ${STATT_STORNO}`,
    ];
  const probleme: string[] = [];
  for (const asset of neue) probleme.push(...[await anlageProblem(q, asset, documentId)].filter((p) => p !== null));
  for (const nachtrag of nachtraege) {
    const [afa] = await q
      .select({ year: d.year })
      .from(d)
      .where(and(eq(d.assetId, nachtrag.assetId), sql`${d.year} >= ${jahrVon(nachtrag.date)}`))
      .limit(1);
    if (afa)
      probleme.push(`Die nachträglichen Kosten stecken schon in der gebuchten AfA ${afa.year} von „${nachtrag.name}“ und lassen sich nicht mehr zurücknehmen.`);
  }
  return probleme;
}

/** Prüft noch einmal unter Sperre und bucht zurück, was für die Anlagen des Belegs gebucht ist, jede Buchung an ihrem Tag */
export async function anlagenStornieren(tx: Tx, books: Books, documentId: string, date: string): Promise<void> {
  const nachgetragen = tx.select({ id: n.assetId }).from(n).where(eq(n.documentId, documentId));
  // Dieselbe Reihenfolge wie beim Buchen der AfA
  const anlagen = await tx
    .select({ id: a.id, documentId: a.documentId })
    .from(a)
    .where(or(eq(a.documentId, documentId), inArray(a.id, nachgetragen)))
    .orderBy(asc(a.acquisitionDate), asc(a.id))
    .for("update");
  const [problem] = await anlagenStornoIssues(tx, documentId, date);
  if (problem) throw new UserError(problem);
  for (const anlage of anlagen.filter((x) => x.documentId === documentId))
    for (const { id } of await gueltigeBuchungen(tx, anlage.id)) await postReversalOf(tx, books, id);
}
