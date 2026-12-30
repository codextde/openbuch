import { sql, type SQL } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { rechnungsFaelligkeiten } from "../../rechnungen/index.ts";
import { fail, type ApiResult } from "../http.ts";
import { geaendertSql, type ListenArt } from "./aenderungen.ts";
import type { ListenFilter } from "./listen.ts";

/*
 * Das Verzeichnis hinter den Listen der API: jede Belegart und die Stammdaten mit denselben Spalten. Filter, Reihenfolge und
 * Seite wählt die Datenbank; erst die IDs einer Seite liest der Aufrufer dann vollständig. `wo` schränkt eine Art über ihre
 * eigene Tabelle ein, etwa schema.documents.status; beim Lieferschein liegen Entwürfe und festgeschriebene zusammen in `l`.
 */

const SPALTEN = sql.raw("(art, id, typ, number, state, date, laut_beleg, contact_id, name, gross, beleg_faellig, created_at)");
/** Zeilen je Art mit SPALTEN; bei Rechnungen kommt „überfällig“ aus rechnungsFaelligkeiten */
const GRUND: Record<ListenArt, (wo: SQL, heute: SQL) => SQL> = {
  rechnung: (wo) => sql`
    select 'rechnung' as art, invoices.id, case when invoices.kind <> 'rechnung' then invoices.kind::text when invoices.variant = 'abschlag' then 'abschlagsrechnung'
        when invoices.variant = 'schluss' then 'schlussrechnung' else 'rechnung' end as typ, invoices.number, invoices.status::text as state,
        invoices.issue_date as date, invoices.due_date, kunde.id as contact_id, coalesce(invoices.buyer ->> 'name', kunde.name, '–') as name,
        invoices.gross::bigint as gross, false as overdue, invoices.created_at
      from invoices left join contacts kunde on kunde.id = haben_openbuch_kontakt(invoices.id, invoices.contact_id) where ${wo}`,
  angebot: (wo) => sql`
    select 'angebot', quotes.id, 'angebot', quotes.number, quotes.status::text, quotes.issue_date, quotes.valid_until, kunde.id,
        coalesce(quotes.buyer ->> 'name', kunde.name, '–'), quotes.gross::bigint, false, quotes.created_at
      from quotes left join contacts kunde on kunde.id = haben_openbuch_kontakt(quotes.id, quotes.contact_id) where ${wo}`,
  auftragsbestaetigung: (wo) => sql`
    select 'auftragsbestaetigung', order_confirmations.id, 'auftragsbestaetigung', order_confirmations.number, 'final', order_confirmations.issue_date, null::date,
        order_confirmations.contact_id, order_confirmations.document #>> '{buyer,name}', (order_confirmations.document #>> '{totals,gross}')::bigint, false,
        order_confirmations.created_at
      from order_confirmations where ${wo}`,
  lieferschein: (wo) => sql`
    select 'lieferschein', l.id, 'lieferschein', l.number, l.state, l.issue_date, null::date, l.contact_id, l.name, null::bigint, false, l.created_at from (
      select d.id, null::text as number, 'draft' as state, d.issue_date, coalesce(d.contact_id, a.contact_id) as contact_id, d.order_confirmation_id,
          coalesce(d.recipient ->> 'name', a.document #>> '{buyer,name}', k.name, '') as name, d.external_source, d.external_id, d.created_at
        from delivery_note_drafts d left join order_confirmations a on a.id = d.order_confirmation_id left join contacts k on k.id = d.contact_id
      union all select f.id, f.number, 'final', f.issue_date, f.contact_id, f.order_confirmation_id, f.document #>> '{buyer,name}', f.external_source, f.external_id, f.created_at
        from delivery_notes f) l where ${wo}`,
  beleg: (wo, heute) => sql`
    select 'beleg', documents.id, 'beleg', nullif(documents.invoice_number, ''), case when documents.locked_at is null then 'draft' else 'final' end, documents.document_date,
        documents.due_date, documents.supplier_contact_id, documents.supplier_name, documents.gross::bigint,
        coalesce(documents.due_date < ${heute} and documents.status = 'gebucht' and documents.payment = 'bank'
          and not exists (select 1 from document_cancellations c where c.document_id = documents.id)
          and documents.gross + coalesce((select sum(z.amount) from (select amount from allocations where document_id = documents.id
            union all select amount from cash_entries where document_id = documents.id union all select amount from write_offs where document_id = documents.id
            union all select amount from document_settlements where document_id = documents.id) z), 0) > 0, false), documents.uploaded_at
      from documents where ${wo}`,
  kontakt: (wo) => sql`
    select 'kontakt', contacts.id, 'kontakt', contacts.kundennummer, 'final', null::date, null::date, contacts.id, contacts.name, null::bigint, false, contacts.created_at
      from contacts where ${wo}`,
  artikel: (wo) => sql`
    select 'artikel', articles.id, 'artikel', articles.number, 'final', null::date, null::date, null::uuid, articles.description, articles.unit_price::bigint, false,
        articles.created_at
      from articles where ${wo}`,
};

/** Reihenfolge ohne `sort`, wie die Liste der App; auch unter Gleichen */
const REIHENFOLGE: Record<ListenArt, SQL> = {
  rechnung: sql`date desc, number desc nulls first, created_at desc, id desc`,
  angebot: sql`number desc nulls first, created_at desc, id`,
  auftragsbestaetigung: sql`date desc, created_at desc, id desc`,
  lieferschein: sql`state, case when state = 'final' then date end desc, created_at desc, id desc`,
  beleg: sql`created_at desc, id desc`,
  kontakt: sql`name, id`,
  artikel: sql`number, name, id`,
};
const NATUERLICH = sql.raw("collate haben_openbuch_natuerlich");
const SORTIERT: Record<string, SQL> = {
  date: sql`date`,
  dueDate: sql`due_date`,
  gross: sql`gross`,
  updatedAt: sql`am`,
  number: sql`number ${NATUERLICH}`,
  name: sql`name ${NATUERLICH}`,
};

export interface Auswahl {
  arten: readonly ListenArt[];
  filter: ListenFilter;
  limit: number;
  offset: number;
  heute: string;
  /** Einschränkung einer Art über ihre Tabelle */
  wo?: Partial<Record<ListenArt, SQL | undefined>>;
  typen?: readonly string[] | null;
  state?: string | undefined;
  contactId?: string | undefined;
  overdue?: boolean | undefined;
}

export interface Eintrag {
  art: ListenArt;
  id: string;
  dueDate: string | null;
  contactId: string | null;
}

export interface Seite {
  eintraege: Eintrag[];
  total: number;
  /** Nur mit updatedSince: Ab hier geht es weiter, null auf der letzten Seite */
  nextCursor?: string | null;
}

/** Was beim Abgleich nicht zusammenpasst; null = in Ordnung */
export function abgleichProblem({ updatedSince, cursor, sort }: ListenFilter, offset: number): ApiResult | null {
  const absage = (path: string, message: string) => fail("validation_failed", message, { issues: [{ path, message }] });
  if (!updatedSince) return cursor ? absage("cursor", "cursor gibt es nur zusammen mit updatedSince.") : null;
  if (sort && sort !== "updatedAt") return absage("sort", "Mit updatedSince kommt die Liste nach updatedAt sortiert; lass sort weg.");
  if (offset > 0)
    return absage("offset", "Mit updatedSince geht es mit cursor weiter (nextCursor der vorigen Seite): Über offset fehlte, was sich dazwischen ändert.");
  return null;
}

type Zeile = { total: number; art: ListenArt | null; id: string; due_date: string | null; contact_id: string | null; zeiger: string };

const und = (teile: (SQL | false | null | undefined | "")[]) => {
  const gueltig = teile.filter((teil): teil is SQL => Boolean(teil));
  return gueltig.length === 0 ? sql`true` : sql.join(gueltig, sql` and `);
};

function reihenfolge({ arten, filter: { sort, updatedSince } }: Auswahl): SQL {
  if (updatedSince) return sql`am, id`;
  const sonst = arten.length === 1 ? REIHENFOLGE[arten[0]!] : sql`art, created_at desc, id`;
  if (!sort) return sonst;
  const richtung = sort.startsWith("-") ? sql`desc` : sql`asc`;
  return sql`${SORTIERT[sort.replace("-", "")]!} ${richtung} nulls last, ${sonst}`;
}

/** Eine Seite IDs mit der Zahl aller Treffer */
export async function verzeichnisSeite(auswahl: Auswahl): Promise<Seite> {
  const { arten, filter, limit, offset, heute, wo = {}, typen, state, contactId, overdue } = auswahl;
  const { number, dateFrom, dateTo, updatedSince, cursor, sort } = filter;
  if (arten.length === 0) return { eintraege: [], total: 0 };
  const faellig = overdue !== undefined || sort?.endsWith("dueDate") ? arten.includes("rechnung") : false;
  const faelligkeiten = faellig ? await rechnungsFaelligkeiten(heute) : [];
  const [seitdem, danach] = cursor?.split("_") ?? [];
  const zeilen = sql.join(
    arten.map((art) => GRUND[art](wo[art] ?? sql`true`, sql`${heute}::date`)),
    sql` union all `,
  );
  const mitZeit = updatedSince !== undefined || sort?.endsWith("updatedAt") === true;
  const rows = await db.execute<Zeile>(sql`
    with zeile ${SPALTEN} as (${zeilen}),
    faellig as (select * from jsonb_to_recordset(${JSON.stringify(faelligkeiten)}::text::jsonb) as f(id uuid, "dueDate" date, overdue boolean)),
    zeit as (${mitZeit ? geaendertSql(arten, updatedSince) : sql`select null::uuid as id, null::timestamptz as am where false`}),
    passend as materialized (
      select art, zeile.id, number, state, date, contact_id, name, gross, created_at, coalesce(faellig."dueDate", laut_beleg) as due_date, zeit.am
        from zeile left join faellig on faellig.id = zeile.id ${updatedSince ? sql`join` : sql`left join`} zeit on zeit.id = zeile.id
       where ${und([
         typen && sql`typ = any(${sql.param([...typen])}::text[])`,
         state && sql`state = ${state}`,
         contactId && sql`contact_id = ${contactId}::uuid`,
         number && sql`lower(number) = lower(${number})`,
         dateFrom && sql`date >= ${dateFrom}::date`,
         dateTo && sql`date <= ${dateTo}::date`,
         overdue !== undefined && sql`(beleg_faellig or coalesce(faellig.overdue, false)) = ${overdue}`,
       ])}),
    seite as (
      select *, row_number() over (order by ${reihenfolge(auswahl)}) as platz from passend
       where ${cursor ? sql`(am, id) > (${seitdem}::timestamptz, ${danach}::uuid)` : sql`true`}
       order by platz limit ${limit + 1} offset ${offset})
    select (select count(*)::int from passend) as total, seite.art, seite.id, seite.due_date::text, seite.contact_id,
           to_char(seite.am at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || seite.id as zeiger
      from (select 1) eins left join seite on true order by seite.platz`);
  const eintraege = rows.flatMap(({ art, id, due_date, contact_id }) => (art ? [{ art, id, dueDate: due_date, contactId: contact_id }] : []));
  return {
    eintraege: eintraege.slice(0, limit),
    total: rows[0]?.total ?? 0,
    ...(updatedSince ? { nextCursor: eintraege.length > limit ? rows[limit - 1]!.zeiger : null } : {}),
  };
}

/** Antwort einer Liste: die gelesenen Zeilen in der Reihenfolge der Seite */
export const seitenAntwort = <T>({ total, nextCursor }: Seite, data: T[], { limit, offset }: { limit: number; offset: number }) => ({
  data,
  total,
  limit,
  offset,
  ...(nextCursor === undefined ? {} : { nextCursor }),
});

export const idsVon = ({ eintraege }: Seite) => eintraege.map(({ id }) => id);

/** true und false aus der Adresse */
export const wahr = (wert: "true" | "false" | undefined) => (wert === undefined ? undefined : wert === "true");

/** Gelesene Zeilen in der Reihenfolge der Seite; eine inzwischen gelöschte fehlt */
export function inReihenfolge<T extends { id: string }>({ eintraege }: Seite, rows: readonly T[]): T[] {
  const nachId = new Map(rows.map((row) => [row.id, row]));
  return eintraege.flatMap(({ id }) => nachId.get(id) ?? []);
}
