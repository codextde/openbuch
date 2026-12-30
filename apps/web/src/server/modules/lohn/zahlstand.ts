import { type Cents, compactIban, type Lohnmonat, type Lohnumsatz, type LohnZahlstand, lohnZahlstaende, type Lohnzahlung } from "@haben/core";
import { sql } from "drizzle-orm";
import { type Db, db, type Tx } from "../../db/index.ts";
import { monatText } from "./bezuege.ts";
import { nochAbzuziehen, verschobeneBetraege } from "./korrektur-offen.ts";

/*
 * Was für welchen Monat und welche Person noch zu zahlen ist (docs/lohn-korrektur.md). Die einzige Antwort darauf: Die Seite
 * Lohn, die Liste der Überweisungen, die SEPA-Datei, der Auftrag an die Bank und die Kasse lesen sie hier. Zu zahlen ist, was die
 * gültige Abrechnung auszahlt, ohne was ein anderer Monat verrechnet; gezahlt ist, was zu irgendeiner Abrechnung des Monats
 * hinausging: in einer Datei oder einem Auftrag, bar, als überwiesen vermerkt oder im Bankabgleich dem Lohn zugeordnet.
 */

type Zeile = Record<string, unknown>;

interface Monatszeile extends Zeile {
  /** Gültige Abrechnung des Monats */
  id: string;
  employee_id: string;
  year: number;
  month: number;
  zahltag: string;
  auszahlung: string;
  abschlag: string;
}

const monate = (q: Db | Tx) =>
  q.execute<Monatszeile>(sql`
    select p.id, p.employee_id, p.year, p.month, p.zahltag::text, p.auszahlung,
           coalesce((select -sum((b ->> 'betrag')::bigint) from jsonb_array_elements(p.bestandteile) b where b ->> 'lohnart' = 'abschlag'), 0) as abschlag
      from payslips p
     where p.locked_at is not null and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`);

/** Referenzen von Überweisungen aus OpenBuch, die der Umsatz `x` nennt: als EndToEndId oder im Verwendungszweck */
const REFERENZEN = sql`(select x.end_to_end_id as ref where x.end_to_end_id like 'HABEN-%'
  union select m[1] from regexp_matches(x.purpose, 'HABEN-[0-9A-Za-z]+', 'g') m)`;

/** Zahlungen, die an einer Abrechnung des Monats hängen, je gültiger Abrechnung; ohne die nie ausgeführten Überweisungen */
const zahlungen = (q: Db | Tx, ohne: string | undefined) =>
  q.execute<{ id: string; art: "datei" | "auftrag" | "bar" | "vermerk"; betrag: string; seit: string | null; verbucht: boolean }>(sql`
    with umsatz as (
      select r.ref, x.bank_account_id, x.booking_date,
             exists (select 1 from allocations z where z.transaction_id = x.id and z.reverses_id is null
               and not exists (select 1 from allocations r where r.reverses_id = z.id)) as zugeordnet
        from bank_transactions x cross join lateral ${REFERENZEN} r
       where x.amount < 0 and (x.end_to_end_id like 'HABEN-%' or x.purpose like '%HABEN-%')),
    zahlung as (
      select i.payslip_id, case when exists (select 1 from openbuch_zahlungsauftraege o where o.transfer_id = t.id) then 'auftrag' else 'datei' end as art,
             i.amount as betrag, ((t.created_at at time zone 'Europe/Berlin')::date)::text as seit, coalesce(b.zugeordnet, false) as verbucht
        from sepa_payslip_items i
        join sepa_transfers t on t.id = i.transfer_id
        left join lateral (
          select u.zugeordnet from umsatz u
           where u.ref = i.end_to_end_id and u.bank_account_id = t.bank_account_id and u.booking_date >= t.created_at::date - 1
           order by u.booking_date limit 1) b on true
        left join lateral (
          select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = i.end_to_end_id order by v.created_at desc limit 1) v on true
       where t.id <> ${ohne ?? "00000000-0000-0000-0000-000000000000"} and (b.zugeordnet is not null or v.nicht_ausgefuehrt is not true)
      union all
      select l.payslip_id, 'bar', -c.amount, null, true
        from openbuch_lohn_barzahlungen l join cash_entries c on c.id = l.cash_entry_id
       where not exists (select 1 from cash_entries r where r.reverses_id = c.id)
      union all
      select substr(e.schluessel, 6)::uuid, 'vermerk', e.betrag, null, false
        from (select distinct on (schluessel) schluessel, betrag, erledigt from openbuch_zahlung_erledigt
               where schluessel like 'lohn:%' order by schluessel, created_at desc) e
       where e.erledigt)
    select p.id, z.art, z.betrag, z.seit, z.verbucht
      from zahlung z
      join payslips d on d.id = z.payslip_id
      join payslips p on p.employee_id = d.employee_id and p.year = d.year and p.month = d.month and p.locked_at is not null
       and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`);

/** Dem Lohn zugeordnete Umsätze, die keine dieser Überweisungen nennen, mit dem Konto der Gegenseite */
const umsaetze = (q: Db | Tx) =>
  q.execute<{ betrag: string; tag: string; iban: string }>(sql`
    select -z.amount as betrag, x.booking_date::text as tag, x.counterparty_iban as iban
      from allocations z join bank_transactions x on x.id = z.transaction_id
     where z.kind = 'lohn' and z.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = z.id)
       and coalesce(x.counterparty_iban, '') <> ''
       and (z.amount > 0 or not exists (
         select 1 from ${REFERENZEN} r join sepa_payslip_items i on i.end_to_end_id = r.ref))`);

/** Alle Konten einer Person: aus den Stammdaten, den Abrechnungen und den bisherigen Überweisungen */
async function kontoinhaber(q: Db | Tx): Promise<Map<string, string[]>> {
  const zeilen = await q.execute<{ iban: string; person: string }>(sql`
    select iban, id as person from employees where iban <> ''
    union select mitarbeiter ->> 'iban', employee_id from payslips where coalesce(mitarbeiter ->> 'iban', '') <> ''
    union select i.creditor_iban, p.employee_id from sepa_payslip_items i join payslips p on p.id = i.payslip_id`);
  const personen = new Map<string, string[]>();
  for (const { iban, person } of zeilen) {
    const key = compactIban(iban);
    personen.set(key, [...new Set([...(personen.get(key) ?? []), person])]);
  }
  return personen;
}

/**
 * Zahlstand je gültiger Abrechnung (deren Id); `ohne`: so, als gäbe es diese Datei oder diesen Auftrag nicht (transfer_id). Geladen
 * werden immer alle Monate, weil ein Umsatz im Bankabgleich nicht sagt, zu welchem er gehört.
 */
export async function ladeLohnZahlstaende(q: Db | Tx = db, ohne?: string): Promise<Map<string, LohnZahlstand>> {
  const gueltige = await monate(q);
  if (gueltige.length === 0) return new Map();
  const [verschoben, gezahlt, zugeordnet] = [await verschobeneBetraege(q), await zahlungen(q, ohne), await umsaetze(q)];
  const personen = zugeordnet.length > 0 ? await kontoinhaber(q) : new Map<string, string[]>();
  const jeAbrechnung = new Map<string, Lohnzahlung[]>();
  for (const { id, art, betrag, seit, verbucht } of gezahlt)
    jeAbrechnung.set(id, [...(jeAbrechnung.get(id) ?? []), { art, betrag: Number(betrag), seit, verbucht }]);
  return lohnZahlstaende(
    gueltige.map((m): Lohnmonat => {
      const abschlag: Cents = Number(m.abschlag);
      return {
        id: m.id,
        person: m.employee_id,
        zahltag: m.zahltag,
        soll: Number(m.auszahlung) + abschlag - (verschoben.get(`${m.employee_id}:${monatText(m.year, m.month)}`) ?? 0),
        zahlungen: [...(jeAbrechnung.get(m.id) ?? []), ...(abschlag > 0 ? [{ art: "abschlag" as const, betrag: abschlag, seit: null, verbucht: false }] : [])],
      };
    }),
    zugeordnet.map((u): Lohnumsatz => ({ betrag: Number(u.betrag), tag: u.tag, personen: personen.get(compactIban(u.iban)) ?? [] })),
  );
}

/** Was jetzt zu zahlen ist: der offene Betrag, sonst noch einmal, was nur in Dateien steht; null, wenn nichts bleibt */
export const zahlbetrag = (s: LohnZahlstand): Cents | null => s.offen || s.ohneDateien || null;

/** Was Personen zu viel bekommen haben und zurückzahlen oder mit einem nächsten Lohn verrechnen: Es steckt im Saldo der Lohnverbindlichkeiten und mindert ihn */
export const ueberzahlteLoehne = async (q: Db | Tx, staende: ReadonlyMap<string, LohnZahlstand>): Promise<Cents> =>
  [...staende.values()].reduce((summe, s) => summe + s.ueberzahlt, await nochAbzuziehen(q));

/** Warum nichts mehr zu zahlen ist, auch nicht noch einmal */
export function bezahltText({ gezahlt }: LohnZahlstand): string {
  if (gezahlt.auftrag > 0)
    return "Dazu gibt es schon einen Auftrag an die Bank. Hat sie ihn nicht ausgeführt, vermerke das unter „An die Bank“ oder „Erzeugt“.";
  if (gezahlt.vermerk > 0) return "Dieser Lohn ist unter „Überweisungen“ als überwiesen vermerkt. Stimmt das nicht, nimm den Vermerk dort zurück.";
  if (gezahlt.bar > 0) return "Dieser Lohn ist schon bar ausgezahlt.";
  return "Dieser Lohn ist laut Bankabgleich schon bezahlt.";
}
