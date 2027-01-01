import {
  anlagenPosten,
  type Cents,
  depreciationAccount,
  type Kontenrahmen,
  kalenderjahr,
  monatsendeVon,
  nutztHandelsplan,
  wirtschaftsjahr,
  wirtschaftsjahrNummer,
} from "@haben/core";
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { afaEinstellung } from "../../db/openbuch/anlagen.ts";
import { loadCostCenterCodes } from "../kostenstellen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { imBestand } from "./openbuch/anlagen-bestand.ts";
import { geltendeAnlageBuchungen } from "./anlagen-storno.ts";
import { anlagenkonto } from "./anlagenkonto.ts";
import { withAdditions } from "./asset-nachtrag.ts";
import { scheduleOf } from "./asset-plan.ts";
import { afaSperren } from "./asset-sperre.ts";
import { bookOpening } from "./assets-buchen.ts";
import { type Asset, bookedYears } from "./assets.ts";
import { postReversalOf } from "./gegenbuchung.ts";
import { iabHerabsetzungen } from "./iab.ts";
import { openBooks, post } from "./ledger.ts";

/*
 * AfA monatlich buchen, auf Wunsch statt einmal im Jahr: am Monatsletzten der Anteil, den auch die BWA zeigt
 * (anlagenPosten in @haben/core), Computer und GWG also ganz im Monat der Anschaffung. Das Jahr bucht weiter
 * „AfA … buchen“ mit dem Rest, der Sonder-AfA, dem Abgang und der Privatnutzung (assets-buchen.ts); erst das legt die
 * Anlage fest. Was gebucht ist, steht im Journal: Der Monat bekommt den Stand laut Plan abzüglich des schon Gebuchten,
 * eine geänderte Nutzungsdauer gleicht sich so im nächsten Monat aus.
 */

export interface MonatlichGebucht {
  betrag: Cents;
  /** Letzter gebuchter Monatsletzter und seine Buchung */
  bis: string;
  buchungId: string;
}

/** Monatlich gebuchte AfA je Anlage in einem Wirtschaftsjahr, dessen AfA noch offen ist */
export async function monatlichGebucht(q: Db | Tx, year: number, beginnMonat: number): Promise<Map<string, MonatlichGebucht>> {
  const { von, bis } = wirtschaftsjahr(year, { beginnMonat })!;
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const a = schema.assets;
  const gilt = sql`${e.reversesId} is null and not exists (select 1 from journal_entries g where g.reverses_id = ${e.id})`;
  const rows = await q
    .select({
      ...{ id: a.id, kind: a.kind, method: a.method, account: a.account, konto: l.account, kontenrahmen: e.kontenrahmen },
      betrag: sql<string>`sum(${l.credit} - ${l.debit})`,
      bis: sql<string | null>`(max(${e.date}) filter (where ${gilt}))::text`,
      buchungId: sql<string | null>`(array_agg(${e.id} order by ${e.date} desc) filter (where ${gilt}))[1]`,
    })
    .from(e)
    .innerJoin(a, eq(a.id, e.sourceId))
    .innerJoin(l, eq(l.entryId, e.id))
    .where(
      and(
        eq(e.sourceType, "asset"),
        gte(e.date, von),
        lte(e.date, bis),
        imBestand,
        // Eröffnung einer übernommenen Anlage auf demselben Konto
        sql`${e.id} is distinct from ${a.openingEntryId}`,
        sql`not exists (select 1 from asset_depreciations d where d.asset_id = ${a.id} and d.year = ${year}
              and not exists (select 1 from openbuch_anlagen_afa_storno s where s.depreciation_id = d.id))`,
      ),
    )
    .groupBy(a.id, e.kontenrahmen, l.account);
  // Nach einem Wechsel des Kontenrahmens trägt die Anlage noch die alte Nummer, gebucht wird auf der neuen (anlagenkonto.ts)
  const aufAnlagekonto = rows.filter((r) => r.konto === anlagenkonto(r, r.kontenrahmen as Kontenrahmen));
  return new Map(aufAnlagekonto.flatMap((r) => (r.bis && r.buchungId ? [[r.id, { betrag: Number(r.betrag), bis: r.bis, buchungId: r.buchungId }]] : [])));
}

export async function afaMonatlichAb(q: Db | Tx = db): Promise<string | null> {
  const [row] = await q.select({ ab: afaEinstellung.monatlichAb }).from(afaEinstellung);
  return row?.ab ?? null;
}

/** Schaltet um; gebucht wird ab dem Ende des laufenden Monats, dann mit allem, was seit Jahresbeginn aufgelaufen ist */
export async function afaMonatlichStellen(actor: string, monatlich: boolean, today: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [row] = await tx.select().from(afaEinstellung).for("update");
    if ((row?.monatlichAb != null) === monatlich) return;
    await tx.update(afaEinstellung).set({ monatlichAb: monatlich ? today : null });
  });
}

/** Regelmäßige AfA der Anlage im Jahr, aufgelaufen bis zu einem Monatsletzten */
function aufgelaufen(asset: Asset, jahr: number, afa: Cents, beginnMonat: number, bis: string): Cents {
  const anlage = {
    ...asset,
    jahr,
    beginnMonat,
    gebucht: false,
    afa,
    afaOhneHerabsetzung: afa,
    sonderAfa: 0,
    restbuchwert: 0,
    privatnutzung: [],
    entnahme: null,
  };
  const additions = asset.additions.filter((n) => wirtschaftsjahrNummer(n.date, beginnMonat) === jahr);
  return anlagenPosten({ ...anlage, additions })
    .filter((p) => p.verteilung && p.datum <= bis)
    .reduce((summe, p) => summe + Object.values(p.zeilen).reduce((s, b) => s + b, 0), 0);
}

/** Monatsletzte von `von` bis heute */
function monatsenden(von: string, heute: string): string[] {
  const ende = monatsendeVon(von);
  return ende > heute ? [] : [ende, ...monatsenden(folgetag(ende), heute)];
}

const folgetag = (tag: string) => new Date(Date.parse(`${tag}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Was heute noch zu buchen ist: je Anlage und Monat ein Betrag, nach Monaten geordnet; `von` = erster Monat darin */
async function offeneMonate(q: Db | Tx, today: string) {
  const ab = await afaMonatlichAb(q);
  if (!ab) return [];
  const company = await loadCompany(q);
  const beginnMonat = company.wirtschaftsjahrBeginn;
  // Weiter zurück als ins Vorjahr nie: Was dann noch fehlt, bucht das Jahr
  const vorjahr = wirtschaftsjahr(wirtschaftsjahrNummer(today, beginnMonat) - 1, { beginnMonat })!;
  const enden = monatsenden([ab, vorjahr.von].sort().at(-1)!, today);
  if (enden.length === 0) return [];
  const a = schema.assets;
  const assets = await withAdditions(q, await q.select().from(a).where(imBestand).orderBy(asc(a.acquisitionDate), asc(a.id)));
  const tax = !nutztHandelsplan(company.rechtsform);
  const ids = assets.map((x) => x.id);
  const minderungen = tax && ids.length > 0 ? await iabHerabsetzungen(ids, q) : new Map<string, number>();
  const sperren = afaSperren(q, company);
  const jahre = await bookedYears(ids, q);
  const offen: { asset: Asset; tag: string; betrag: Cents; mehrere: boolean }[] = [];
  for (const jahr of new Set(enden.map((tag) => wirtschaftsjahrNummer(tag, beginnMonat)))) {
    if (await sperren.gesperrt(jahr)) continue;
    const gebucht = await monatlichGebucht(q, jahr, beginnMonat);
    const { von } = wirtschaftsjahr(jahr, { beginnMonat })!;
    for (const asset of assets) {
      // Vor der Eröffnung und vor der Anschaffung gibt es nichts, nach dem Buchen des Jahres auch nicht mehr
      if (jahre.get(asset.id)?.includes(jahr)) continue;
      const row = scheduleOf(asset, jahr, { beginnMonat, tax, herabsetzung: minderungen.get(asset.id) }).find((r) => r.year === jahr);
      const bisher = gebucht.get(asset.id);
      if (!row && !bisher) continue;
      const stand = { summe: bisher?.betrag ?? 0, bis: bisher?.bis ?? null };
      for (const tag of enden.filter((t) => t >= von && wirtschaftsjahrNummer(t, beginnMonat) === jahr && t > (bisher?.bis ?? ""))) {
        const soll = row ? aufgelaufen(asset, jahr, row.depreciation, beginnMonat, tag) : 0;
        if (soll !== stand.summe) {
          const beginn = asset.openingDate ?? asset.acquisitionDate;
          const seit = stand.bis ? folgetag(stand.bis) : [beginn, von].sort().at(-1)!;
          offen.push({ asset, tag, betrag: soll - stand.summe, mehrere: seit.slice(0, 7) < tag.slice(0, 7) });
        }
        Object.assign(stand, { summe: soll, bis: tag });
      }
    }
  }
  return offen.sort((x, y) => x.tag.localeCompare(y.tag));
}

/** Bucht alle abgelaufenen Monate nach; ein zweiter Lauf am selben Tag bucht nichts mehr */
export async function runDueMonatsAfa(today: string): Promise<{ gebucht: number }> {
  if ((await offeneMonate(db, today)).length === 0) return { gebucht: 0 };
  return withActor("system:afa", async (tx) => {
    const a = schema.assets;
    await tx.select({ id: a.id }).from(a).where(imBestand).orderBy(asc(a.acquisitionDate), asc(a.id)).for("update");
    const books = await openBooks(tx);
    const kr = books.kontenrahmen;
    const offen = await offeneMonate(tx, today);
    const eroeffnet = new Set<string>();
    for (const { asset, tag, betrag, mehrere } of offen) {
      if (!eroeffnet.has(asset.id)) await bookOpening(tx, books, asset);
      eroeffnet.add(asset.id);
      const centers = await loadCostCenterCodes(tx, asset, { allowArchived: true });
      const hoehe = Math.abs(betrag);
      const [soll, haben] = betrag > 0 ? [hoehe, 0] : [0, hoehe];
      await post(tx, books, {
        date: tag,
        description: `AfA ${mehrere ? "bis " : ""}${tag.slice(5, 7)}/${kalenderjahr(tag)} · ${asset.name}`,
        sourceType: "asset",
        sourceId: asset.id,
        lines: [
          { account: depreciationAccount(asset.kind, asset.method, kr), debit: soll, credit: haben, taxCode: null, ...centers },
          { account: anlagenkonto(asset, kr), debit: haben, credit: soll, taxCode: null },
        ],
      });
    }
    return { gebucht: offen.length };
  });
}

/**
 * Nimmt monatlich gebuchte AfA einer Anlage zurück, deren Jahr noch offen ist: vor dem Löschen und wenn sich Konto oder
 * Kostenstelle ändert. Der nächste Lauf bucht die Monate mit den neuen Angaben.
 */
export async function monatsAfaZuruecknehmen(tx: Tx, asset: Pick<Asset, "id" | "openingEntryId">): Promise<void> {
  const books = await openBooks(tx);
  for (const { id } of await geltendeAnlageBuchungen(tx, asset.id)) if (id !== asset.openingEntryId) await postReversalOf(tx, books, id);
}
