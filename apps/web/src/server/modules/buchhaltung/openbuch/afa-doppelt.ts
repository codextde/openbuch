import { type AssetKind, type AssetMethod, type Cents, depreciationAccount, type Kontenrahmen, wirtschaftsjahrNummer } from "@haben/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { runDueMonatsAfa } from "../afa-monatlich.ts";
import { afaGilt } from "../anlagen-gueltig.ts";
import { abgegebenFuerAfa } from "../anlagen-storno.ts";
import { afaSperren } from "../asset-sperre.ts";
import { AssetUserError } from "../assets.ts";
import { postReversalOf } from "../gegenbuchung.ts";
import { openBooks } from "../ledger.ts";
import { imBestand } from "./anlagen-bestand.ts";

/*
 * Monatliche AfA, die mehrfach im Journal steht: Nach einem Wechsel des Kontenrahmens fand der stündliche Lauf seine eigenen
 * Buchungen nicht wieder und buchte jeden Monat noch einmal; auch die AfA des Jahres kam dann in voller Höhe dazu. Die
 * Buchungen sind festgeschrieben: Sie bleiben stehen und werden storniert, danach bucht der Lauf jeden Monat einmal.
 */

const { assets: a, assetDepreciations: d, journalEntries: e, journalLines: l } = schema;

export interface DoppelteAfa {
  id: string;
  name: string;
  jahr: number;
  /** So viele Buchungen stehen zu viel im Journal, zusammen mit diesem Betrag */
  anzahl: number;
  betrag: Cents;
  /** Das Jahr nimmt keine Buchung mehr an, auch keinen Storno */
  gesperrt: boolean;
  /** Die Erklärung des Jahres ist abgegeben */
  erklaert: boolean;
}

/** Geltende AfA-Buchungen einer Anlage; `monat`: vom monatlichen Lauf („AfA 01/2026 · …“), sonst vom Jahr („AfA 2026 · …“) */
async function afaBuchungen(q: Db | Tx, id?: string) {
  const rows = await q
    .select({
      ...{ id: e.id, datum: e.date, kontenrahmen: e.kontenrahmen, konto: l.account },
      ...{ anlage: a.id, name: a.name, kind: a.kind, method: a.method },
      monat: sql<boolean>`${e.description} ~ '^AfA (bis )?[0-9]{2}/'`,
      betrag: sql<string>`sum(${l.debit} - ${l.credit})`,
    })
    .from(e)
    .innerJoin(a, eq(a.id, e.sourceId))
    .innerJoin(l, eq(l.entryId, e.id))
    .where(
      and(
        ...[eq(e.sourceType, "asset"), isNull(e.reversesId), imBestand, id ? eq(a.id, id) : undefined],
        sql`${e.description} ~ '^AfA (bis )?([0-9]{2}/)?[0-9]{4} · '`,
        sql`not exists (select 1 from journal_entries g where g.reverses_id = ${e.id})`,
      ),
    )
    .groupBy(e.id, a.id, l.account)
    .orderBy(asc(a.name), asc(a.id), asc(e.date), asc(e.createdAt), asc(e.id));
  return rows
    .filter((r) => r.konto === depreciationAccount(r.kind as AssetKind, r.method as AssetMethod, r.kontenrahmen as Kontenrahmen))
    .map(({ betrag, ...r }) => ({ ...r, betrag: Number(betrag) }));
}

type Buchung = Awaited<ReturnType<typeof afaBuchungen>>[number];

/** Was zu viel ist: neben der vollen AfA des Jahres jeder Monat, in einem offenen Jahr jede weitere Buchung desselben Tages */
function zuViel(buchungen: readonly Buchung[], jahresAfa: Cents | undefined): Buchung[] {
  const monate = buchungen.filter((b) => b.monat);
  if (jahresAfa === undefined) {
    const erste = new Map(monate.toReversed().map((b) => [b.datum, b.id]));
    return monate.filter((b) => erste.get(b.datum) !== b.id);
  }
  const imJahr = buchungen.filter((b) => !b.monat).reduce((s, b) => s + b.betrag, 0);
  return imJahr === jahresAfa ? monate : [];
}

async function funde(q: Db | Tx, id?: string) {
  const buchungen = await afaBuchungen(q, id);
  if (!buchungen.some((b) => b.monat)) return [];
  const { wirtschaftsjahrBeginn } = await loadCompany(q);
  const gebucht = new Map(
    (await q.select({ anlage: d.assetId, jahr: d.year, afa: d.depreciation }).from(d).where(afaGilt)).map((r) => [`${r.anlage}|${r.jahr}`, r.afa]),
  );
  const jeJahr = new Map<string, Buchung[]>();
  for (const b of buchungen) {
    const key = `${b.anlage}|${wirtschaftsjahrNummer(b.datum, wirtschaftsjahrBeginn)}`;
    const bisher = jeJahr.get(key);
    if (bisher) bisher.push(b);
    else jeJahr.set(key, [b]);
  }
  return [...jeJahr].flatMap(([key, alle]) => {
    const doppelt = zuViel(alle, gebucht.get(key));
    const betrag = doppelt.reduce((s, b) => s + b.betrag, 0);
    if (betrag === 0) return [];
    const { anlage, name } = alle[0]!;
    return [{ id: anlage, name, jahr: Number(key.split("|")[1]), anzahl: doppelt.length, betrag, monate: alle.filter((b) => b.monat).map((b) => b.id) }];
  });
}

export async function doppelteMonatsAfa(q: Db | Tx = db): Promise<DoppelteAfa[]> {
  const gefunden = await funde(q);
  if (gefunden.length === 0) return [];
  const sperren = afaSperren(q, await loadCompany(q));
  const ergebnis: DoppelteAfa[] = [];
  for (const { monate: _monate, ...fund } of gefunden)
    ergebnis.push({ ...fund, gesperrt: await sperren.gesperrt(fund.jahr), erklaert: (await abgegebenFuerAfa(q, fund.id, fund.jahr)).erklaerung });
  return ergebnis;
}

/**
 * Storniert die monatliche AfA eines Jahres, in dem sie mehrfach steht, und bucht die Monate gleich einmal neu. Ist die AfA des
 * Jahres schon gebucht, bleibt sie allein stehen. Alle Monate statt nur der doppelten: Ein späterer Lauf kann den Überschuss
 * schon in einem anderen Monat ausgeglichen haben.
 */
export async function doppelteAfaStornieren(actor: string, { id, jahr }: { id: string; jahr: number }, today: string): Promise<{ storniert: number }> {
  const storniert = await withActor(actor, async (tx) => {
    // Zwei Klicks nacheinander: Der zweite wartet hier und findet nichts mehr
    await tx.select({ id: a.id }).from(a).where(eq(a.id, id)).for("update");
    const fund = (await funde(tx, id)).find((f) => f.jahr === jahr);
    if (!fund) throw new AssetUserError(`Für ${jahr} ist keine AfA mehr doppelt gebucht. Lade die Seite neu.`);
    const books = await openBooks(tx);
    for (const buchung of fund.monate) await postReversalOf(tx, books, buchung);
    return fund.monate.length;
  });
  await runDueMonatsAfa(today);
  return { storniert };
}
