import {
  addDays,
  type Cents,
  compactIban,
  datumText,
  formatEuro,
  type Lohnmonat,
  type Lohnumsatz,
  type LohnZahlstaende,
  type LohnZahlstand,
  lohnZahlstaende,
  type Lohnzahlung,
} from "@haben/core";
import { sql } from "drizzle-orm";
import { REFERENZEN, ZUORDNUNG_GILT, ZURUECKGEGEBEN } from "../../db/bank-rueckgabe.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { monatText } from "./bezuege.ts";
import { nochZuVerrechnen, verschobeneBetraege } from "./korrektur-offen.ts";

/*
 * Was für welchen Monat und welche Person noch zu zahlen ist (docs/lohn-korrektur.md). Die einzige Antwort darauf: Die Seite
 * Lohn, die Liste der Überweisungen, die SEPA-Datei, der Auftrag an die Bank und die Kasse lesen sie hier. Zu zahlen ist, was die
 * gültige Abrechnung auszahlt, ohne was ein anderer Monat verrechnet; gezahlt ist, was zu irgendeiner Abrechnung des Monats
 * hinausging: in einer Datei oder einem Auftrag, bar, als überwiesen vermerkt oder im Bankabgleich dem Lohn zugeordnet.
 */

type Zeile = Record<string, unknown>;

interface Monatszeile extends Zeile {
  /** Gültige Abrechnung des Monats, sonst die zuletzt stornierte: Was zu ihr gezahlt ist, hat die Person zu viel */
  id: string;
  gueltig: boolean;
  /** Alle festgeschriebenen des Monats */
  alle: string[];
  employee_id: string;
  year: number;
  month: number;
  zahltag: string;
  auszahlung: string;
  abschlag: string;
}

const monate = (q: Db | Tx) =>
  q.execute<Monatszeile>(sql`
    select distinct on (p.employee_id, p.year, p.month) p.id, c.id is null as gueltig, p.employee_id, p.year, p.month, p.zahltag::text,
           array_agg(p.id) over (partition by p.employee_id, p.year, p.month) as alle,
           case when c.id is null then p.auszahlung else 0 end as auszahlung,
           case when c.id is null then coalesce((select -sum((b ->> 'betrag')::bigint) from jsonb_array_elements(p.bestandteile) b where b ->> 'lohnart' = 'abschlag'), 0)
                else 0 end as abschlag
      from payslips p left join payslip_cancellations c on c.payslip_id = p.id
     where p.locked_at is not null
     order by p.employee_id, p.year, p.month, c.id is null desc, p.locked_at desc`);

interface Zahlungszeile extends Zeile {
  payslip_id: string;
  art: "datei" | "auftrag" | "bar" | "vermerk";
  betrag: string;
  seit: string | null;
  bis: string | null;
  verbucht: boolean;
  gefunden: boolean;
  ref: string | null;
  sammler: string | null;
}

/** So viele Tage nach der Ausführung hat die Bank sicher gebucht */
const BUCHUNGSTAGE = 10;

/** Zahlungen, die an einer Abrechnung hängen, ohne die nie ausgeführten und die zurückgekommenen Überweisungen */
const zahlungen = (q: Db | Tx, ohne: string | undefined) =>
  q.execute<Zahlungszeile>(sql`
    with umsatz as (
      select r.ref, bool_or(not haben_bank_neutralized(x.id)) as gefunden, bool_or(${ZURUECKGEGEBEN}) as zurueck
        from bank_transactions x cross join lateral ${REFERENZEN} r
       where x.amount < 0 and (x.end_to_end_id like 'HABEN-%' or x.purpose like '%HABEN-%')
       group by r.ref)
    select i.payslip_id, case when exists (select 1 from openbuch_zahlungsauftraege o where o.transfer_id = t.id) then 'auftrag' else 'datei' end as art,
           i.amount as betrag, ((t.created_at at time zone 'Europe/Berlin')::date)::text as seit,
           (greatest((t.created_at at time zone 'Europe/Berlin')::date, coalesce(u.ausfuehrung, t.execution_date)) + ${sql.raw(String(BUCHUNGSTAGE))})::text as bis,
           false as verbucht, coalesce(b.gefunden, false) as gefunden, i.end_to_end_id as ref, t.id || ':' || coalesce(u.ausfuehrung, t.execution_date) as sammler
      from sepa_payslip_items i
      join sepa_transfers t on t.id = i.transfer_id
      left join openbuch_ueberweisung_posten u on u.end_to_end_id = i.end_to_end_id
      left join umsatz b on b.ref = i.end_to_end_id
      left join lateral (
        select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = i.end_to_end_id order by v.created_at desc limit 1) v on true
     where t.id <> ${ohne ?? "00000000-0000-0000-0000-000000000000"}
       and (coalesce(b.gefunden, false) or (b.zurueck is not true and v.nicht_ausgefuehrt is not true))
    union all
    select l.payslip_id, 'bar', -c.amount, null, null, true, false, null, null
      from openbuch_lohn_barzahlungen l join cash_entries c on c.id = l.cash_entry_id
     where not exists (select 1 from cash_entries r where r.reverses_id = c.id)
    union all
    select substr(e.schluessel, 6)::uuid, 'vermerk', e.betrag, null, null, false, false, null, null
      from (select distinct on (schluessel) schluessel, betrag, erledigt from openbuch_zahlung_erledigt
             where schluessel like 'lohn:%' order by schluessel, created_at desc) e
     where e.erledigt`);

/** Dem Lohn zugeordnete Umsätze mit dem Konto der Gegenseite und den Löhnen, deren Überweisung sie nennen */
const umsaetze = (q: Db | Tx) =>
  q.execute<{ betrag: string; tag: string; iban: string; refs: { ref: string; payslip: string }[] }>(sql`
    select -z.amount as betrag, x.booking_date::text as tag, coalesce(x.counterparty_iban, '') as iban,
           coalesce((select jsonb_agg(jsonb_build_object('ref', r.ref, 'payslip', i.payslip_id) order by r.ref)
             from ${REFERENZEN} r join sepa_payslip_items i on i.end_to_end_id = r.ref), '[]'::jsonb) as refs
      from allocations z join bank_transactions x on x.id = z.transaction_id
     where z.kind = 'lohn' and ${ZUORDNUNG_GILT}`);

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

/** So weit vor dem Zahltag kann ein Abschlag schon abgegangen sein, und so spät danach bucht ihn die Bank noch */
const ABSCHLAG = { vorher: 62, nachher: 15 };

const lohnzahlung = ({ art, betrag, seit, bis, verbucht, gefunden, ref, sammler }: Zahlungszeile): Lohnzahlung => ({
  ...{ art, betrag: Number(betrag), seit, bis, verbucht, gefunden },
  ...(ref !== null && sammler !== null ? { ref, sammler } : {}),
});

export interface Lohnstand extends LohnZahlstaende {
  /** Zum Saldo der Lohnverbindlichkeiten dazu, damit er nennt, was jetzt zu zahlen ist: Überzahltes und was ein nächster Lohn verrechnet */
  saldoAusgleich: Cents;
}

/**
 * Zahlstand je gültiger Abrechnung (deren Id) und was Personen zu viel haben; `ohne`: so, als gäbe es diese Datei oder diesen
 * Auftrag nicht (transfer_id). Geladen werden immer alle Monate, weil ein Umsatz im Bankabgleich nicht sagt, zu welchem er gehört.
 */
export async function ladeLohnZahlstaende(q: Db | Tx = db, ohne?: string): Promise<Lohnstand> {
  const festgeschriebene = await monate(q);
  if (festgeschriebene.length === 0) return { staende: new Map(), ueberzahlt: 0, saldoAusgleich: 0 };
  const [verschoben, gezahlt, zugeordnet] = [await verschobeneBetraege(q), await zahlungen(q, ohne), await umsaetze(q)];
  const personen = zugeordnet.some((u) => u.iban !== "") ? await kontoinhaber(q) : new Map<string, string[]>();
  const monatVon = new Map(festgeschriebene.flatMap((m) => m.alle.map((id) => [id, m.id] as const)));
  const jeMonat = new Map<string, Lohnzahlung[]>();
  for (const z of gezahlt) {
    const monat = monatVon.get(z.payslip_id)!;
    jeMonat.set(monat, [...(jeMonat.get(monat) ?? []), lohnzahlung(z)]);
  }
  const { staende, ueberzahlt } = lohnZahlstaende(
    festgeschriebene.map((m): Lohnmonat => {
      const abschlag: Cents = Number(m.abschlag);
      const vorab = { seit: addDays(m.zahltag, -ABSCHLAG.vorher), bis: addDays(m.zahltag, ABSCHLAG.nachher) };
      return {
        id: m.id,
        person: m.employee_id,
        zahltag: m.zahltag,
        soll: Number(m.auszahlung) + abschlag - (verschoben.get(`${m.employee_id}:${monatText(m.year, m.month)}`) ?? 0),
        zahlungen: [...(jeMonat.get(m.id) ?? []), ...(abschlag > 0 ? [{ art: "abschlag" as const, betrag: abschlag, ...vorab, verbucht: false }] : [])],
      };
    }),
    zugeordnet.map(
      (u): Lohnumsatz => ({
        betrag: Number(u.betrag),
        tag: u.tag,
        personen: personen.get(compactIban(u.iban)) ?? [],
        refs: u.refs.map(({ ref, payslip }) => ({ ref, monat: monatVon.get(payslip)! })),
      }),
    ),
  );
  return {
    staende: new Map(festgeschriebene.filter((m) => m.gueltig).map((m) => [m.id, staende.get(m.id)!])),
    ueberzahlt,
    saldoAusgleich: ueberzahlt - (await nochZuVerrechnen(q)),
  };
}

/** Was jetzt zu zahlen ist: der offene Betrag, sonst noch einmal, was nur in Dateien steht; null, wenn nichts bleibt */
export const zahlbetrag = (s: LohnZahlstand): Cents | null => s.offen || s.ohneDateien || null;

/** Rückfrage, bevor ein Lohn hinausgeht, den eine Zahlung im Bankabgleich schon bezahlt haben kann */
export const unklarText = ({ unklar }: LohnZahlstand): string | null =>
  unklar &&
  `Im Bankabgleich ist eine Lohnzahlung vom ${datumText(unklar.tag)} über ${formatEuro(unklar.betrag)} niemandem sicher zuzuordnen. Prüf, ob es schon dieser Lohn war`;

/** Warum nichts mehr zu zahlen ist, auch nicht noch einmal */
export function bezahltText({ gezahlt }: LohnZahlstand): string {
  if (gezahlt.auftrag > 0)
    return "Dazu gibt es schon einen Auftrag an die Bank. Hat sie ihn nicht ausgeführt, vermerke das unter „An die Bank“ oder „Erzeugt“.";
  if (gezahlt.vermerk > 0) return "Dieser Lohn ist unter „Überweisungen“ als überwiesen vermerkt. Stimmt das nicht, nimm den Vermerk dort zurück.";
  if (gezahlt.bar > 0) return "Dieser Lohn ist schon bar ausgezahlt.";
  return "Dieser Lohn ist laut Bankabgleich schon bezahlt.";
}
