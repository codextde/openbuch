import { addDays, type BelegZurZahlung, type Cents, compactIban, gleicheRechnung, nummerImZweck, parseSkontoTerms, roundHalfAwayFromZero } from "@haben/core";
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { ZURUECKGEGEBEN, ZUORDNUNG_GILT } from "../../../db/bank-rueckgabe.ts";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import { inVorlageSql } from "../../../db/vorlagegrundlage.ts";
import { today } from "../../../today.ts";
import { paidByTarget } from "../../rechnungen/index.ts";
import { type DocumentPayee, documentPayees, ibanDecisions, payeeIbans } from "../document-payees.ts";
import { mitVertragsnummer } from "./vertragsnummer.ts";
import { vorabBetrag, vorabEmpfaenger } from "./vorab.ts";

/*
 * Belege, auf die eine Zahlung warten kann, so wie die Regel sie braucht (zahlung-zum-beleg.ts in @haben/core): ungebuchte, offene
 * gebuchte und erledigte, deren Überweisung einem anderen Beleg derselben Rechnung zugutekommt, dazu jede Überweisung aus OpenBuch.
 */

export interface GeladenerBeleg extends BelegZurZahlung {
  nummer: string;
  gebucht: boolean;
  /** Storniert, abgelegt oder anders bezahlt, aber überwiesen: Er zählt nur, damit ein anderer Beleg derselben Rechnung die Überweisung erbt */
  erledigt: boolean;
}

interface Ueberweisung {
  beleg: string;
  referenz: string;
  betrag: Cents;
  skonto: Cents;
  kontoId: string;
  ab: string;
  gefunden: boolean;
  /** Ihre Abbuchung ist dem Beleg zugeordnet und steckt schon in dessen offenem Betrag */
  verrechnet: boolean;
}

const d = schema.documents;
// Als Text: In der Spaltenliste schreibt drizzle nur "id", das träfe in den Unterabfragen deren eigene Spalte
const BELEG_ID = sql.raw("documents.id");
const STORNIERT = sql<boolean>`exists (select 1 from document_cancellations c where c.document_id = ${BELEG_ID})`;
const UNGEBUCHT = sql`(${d.status} <> 'gebucht' and ${d.abgelegtAm} is null and ${d.payment} = 'bank' and not ${inVorlageSql(d)})`;
const GEBUCHT = sql`(${d.status} = 'gebucht' and ${d.payment} = 'bank' and not ${STORNIERT})`;
const ERLEDIGT = sql<boolean>`((${STORNIERT} and not exists (select 1 from documents n where n.replaces_document_id = ${BELEG_ID}))
  or (${d.status} <> 'gebucht' and (${d.abgelegtAm} is not null or ${d.payment} <> 'bank')))`;
const ERLEDIGT_UEBERWIESEN = sql`(${ERLEDIGT} and exists (select 1 from sepa_transfer_items i where i.document_id = ${BELEG_ID}))`;
/** Gebucht, mit anderen in einem Auftrag überwiesen und noch keiner Abbuchung zugeordnet: Die Bank kann alle als eine Summe abbuchen */
const GEBUCHT_IM_SAMMLER = sql`(${GEBUCHT} and not exists (select 1 from allocations z where z.document_id = ${BELEG_ID} and ${ZUORDNUNG_GILT})
  and exists (select 1 from sepa_transfer_items i join sepa_transfers t on t.id = i.transfer_id where i.document_id = ${BELEG_ID} and t.number_of_transactions > 1))`;

/** Vorbereitete Überweisung zum Beleg, die neueste zuerst */
const vorbereitet = (spalte: "iban" | "zweck", nurOffene = false) =>
  sql<string | null>`(select u.${sql.raw(spalte)} from openbuch_ueberweisungen u where u.document_id = ${BELEG_ID} and u.art = 'beleg'
    ${nurOffene ? sql`and u.status = 'vorbereitet'` : sql``} order by u.created_at desc limit 1)`;

function zeilen(bedingung: SQL, q: Db | Tx) {
  return q
    .select({
      ...{ id: d.id, nummer: d.invoiceNumber, name: vorabEmpfaenger, datum: d.documentDate, hochgeladen: d.uploadedAt, betrag: vorabBetrag },
      gebucht: sql<boolean>`${d.status} = 'gebucht'`,
      erledigt: ERLEDIGT,
      zweck: vorbereitet("zweck"),
      vorbereiteteIban: vorbereitet("iban"),
      teilbetrag:
        sql<Cents | null>`(select u.betrag from openbuch_ueberweisungen u where u.document_id = ${BELEG_ID} and u.art = 'beleg' and u.status = 'vorbereitet')`.mapWith(
          Number,
        ),
      // Vom Beleg gelesen und noch nicht bestätigt: Als Ziel einer Überweisung reicht das nicht, um eine Abbuchung zu erkennen schon
      gelesen: sql<(string | null)[]>`array[${d.extraction} ->> 'iban', ${d.extraction} -> 'girocode' ->> 'iban', ${d.extraction} ->> 'lieferantIban']`,
    })
    .from(d)
    .where(and(eq(d.currency, "EUR"), bedingung));
}

/** Überweisungen zu diesen Belegen und zu den stornierten, die sie ersetzen; was die Bank nicht ausführte oder zurückgab, fehlt */
async function ueberweisungenZu(ids: readonly string[], ohne: string | undefined, q: Db | Tx): Promise<Ueberweisung[]> {
  const rows = await q.execute<
    Record<"beleg" | "referenz" | "betrag" | "skonto" | "konto" | "ausfuehrung" | "erzeugt_am", string> & { gefunden: boolean; verrechnet: boolean }
  >(sql`
    with recursive kette(beleg, davor) as (
      select id, id from jsonb_to_recordset(${JSON.stringify(ids.map((id) => ({ id })))}::text::jsonb) as g(id uuid)
      union select k.beleg, v.replaces_document_id from kette k join documents v on v.id = k.davor where v.replaces_document_id is not null)
    select k.beleg, i.end_to_end_id as referenz, i.amount as betrag, i.skonto, t.bank_account_id as konto, coalesce(p.ausfuehrung, t.execution_date) as ausfuehrung,
           t.created_at as erzeugt_am, b.id is not null as gefunden,
           exists (select 1 from allocations z where z.transaction_id = b.id and z.document_id = k.beleg and ${ZUORDNUNG_GILT}) as verrechnet
      from kette k
      join sepa_transfer_items i on i.document_id = k.davor
      join sepa_transfers t on t.id = i.transfer_id
      left join openbuch_ueberweisung_posten p on p.end_to_end_id = i.end_to_end_id
      left join lateral (
        select x.id, haben_bank_neutralized(x.id) as zurueck from bank_transactions x
         where x.bank_account_id = t.bank_account_id and x.booking_date >= t.created_at::date - 1 and x.amount < 0
           and (x.end_to_end_id = i.end_to_end_id or position(i.end_to_end_id in x.purpose) > 0)
           and (not haben_bank_neutralized(x.id) or ${ZURUECKGEGEBEN})
         order by haben_bank_neutralized(x.id), x.booking_date limit 1) b on true
     where not coalesce(b.zurueck, false) and ${ohne ? sql`t.id <> ${ohne}` : sql`true`}
       and (b.id is not null or not coalesce((select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v
             where v.end_to_end_id = i.end_to_end_id order by v.created_at desc limit 1), false))`);
  return rows.map((r) => ({
    ...{ beleg: r.beleg, referenz: r.referenz, betrag: Number(r.betrag), skonto: Number(r.skonto), kontoId: r.konto },
    ...{ ab: [r.ausfuehrung, today(new Date(r.erzeugt_am))].sort()[1]!, gefunden: r.gefunden, verrechnet: r.verrechnet },
  }));
}

/** Zuordnungen zu diesen Belegen, deren Abbuchung keine Referenz nennt: Jede erledigt eine Überweisung über denselben Betrag vom selben Konto */
async function mitZuordnungen(ueberweisungen: readonly Ueberweisung[], q: Db | Tx): Promise<Ueberweisung[]> {
  const offen = ueberweisungen.filter((u) => !u.gefunden);
  if (offen.length === 0) return [...ueberweisungen];
  const rows = await q.execute<Record<"beleg" | "konto" | "betrag" | "tag", string>>(sql`
    select z.document_id as beleg, x.bank_account_id as konto, -z.amount as betrag, x.booking_date as tag
      from allocations z join bank_transactions x on x.id = z.transaction_id
     where z.document_id in ${[...new Set(offen.map((u) => u.beleg))]} and z.amount < 0 and ${ZUORDNUNG_GILT}
       and coalesce(x.end_to_end_id, '') not like 'HABEN-%' and x.purpose not like '%HABEN-%' order by x.booking_date`);
  const frei = [...rows];
  const erledigt = new Set<Ueberweisung>();
  for (const u of offen.toSorted((a, b) => a.ab.localeCompare(b.ab))) {
    const stelle = frei.findIndex((z) => z.beleg === u.beleg && z.konto === u.kontoId && Number(z.betrag) === u.betrag && z.tag >= u.ab);
    if (stelle < 0) continue;
    frei.splice(stelle, 1);
    erledigt.add(u);
  }
  return ueberweisungen.map((u) => (erledigt.has(u) ? { ...u, gefunden: true, verrechnet: true } : u));
}

/** Was den Beleg auf einmal begleicht: der Rest, der vorbereitete Teil davon und, solange nichts bezahlt ist, der Betrag mit Skonto */
function betraege(offen: Cents, ganz: boolean, teilbetrag: Cents | null, payee: DocumentPayee | undefined): Cents[] {
  if (offen <= 0) return [];
  const stufen = ganz ? parseSkontoTerms(payee?.paymentTerms ?? "") : [];
  const mitSkonto = stufen.map((s) => offen - roundHalfAwayFromZero(((s.base ?? offen) * s.percent) / 10_000));
  return [...new Set([offen, ...(teilbetrag !== null && teilbetrag > 0 && teilbetrag < offen ? [teilbetrag] : []), ...mitSkonto])].filter((b) => b > 0);
}

/** `auchBezahlte`: jeder mit seinem ganzen Betrag, gleich was davon bezahlt ist */
async function geladen(rows: Awaited<ReturnType<typeof zeilen>>, ohne: string | undefined, q: Db | Tx, auchBezahlte = false): Promise<GeladenerBeleg[]> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [payees, entscheidungen, vertrag, bezahlt, ueberweisungen] = [
    await documentPayees(ids, q),
    await ibanDecisions(ids, q),
    await mitVertragsnummer(ids, q),
    await paidByTarget("document_id", ids, q),
    await mitZuordnungen(await ueberweisungenZu(ids, ohne, q), q),
  ];
  return rows.flatMap((r) => {
    const payee = payees.get(r.id);
    // Zahlungen stehen mit dem Vorzeichen des Umsatzes da
    const offen = r.erledigt ? 0 : r.betrag + (bezahlt.get(r.id) ?? 0);
    const eigene = ueberweisungen.filter((u) => u.beleg === r.id);
    const unterwegs = eigene.filter((u) => !u.verrechnet).reduce((summe, u) => summe + u.betrag + u.skonto, 0);
    if (!auchBezahlte && offen <= 0 && !eigene.some((u) => !u.verrechnet)) return [];
    const nummer = r.nummer.trim() || nummerImZweck(r.zweck ?? "") || "";
    const ibans = [...payeeIbans(payee, entscheidungen.get(r.id) ?? []), payee?.einvoiceIban, r.vorbereiteteIban, ...r.gelesen];
    return [
      {
        ...{ id: r.id, name: r.name, nummer: r.nummer.trim(), gebucht: r.gebucht, erledigt: r.erledigt, datum: r.datum },
        nummern: nummer && !vertrag.has(r.id) ? [nummer] : [],
        ibans: [...new Set(ibans.flatMap((iban) => compactIban(iban ?? "") || []))],
        ab: r.datum ?? addDays(today(r.hochgeladen), -90),
        betraege: auchBezahlte ? [r.betrag] : betraege(offen - unterwegs, unterwegs === 0 && offen === r.betrag, r.teilbetrag, payee),
        ueberweisungen: eigene,
      },
    ];
  });
}

/** Alle ungebuchten Belege, die über die Bank zu bezahlen sind, dazu was OpenBuch überwiesen hat und noch aussteht; `ids`: außerdem diese */
export async function wartendeBelege(q: Db | Tx, { ids = [], ohne }: { ids?: readonly string[]; ohne?: string | undefined } = {}): Promise<GeladenerBeleg[]> {
  const gefragt = ids.length > 0 ? and(inArray(d.id, [...ids]), GEBUCHT) : undefined;
  return geladen(await zeilen(or(UNGEBUCHT, ERLEDIGT_UEBERWIESEN, GEBUCHT_IM_SAMMLER, gefragt)!, q), ohne, q);
}

/** Offene gebuchte Belege über einen dieser Beträge: Kommen auch sie infrage, ist nicht klar, wohin eine Abbuchung gehört */
export async function gebuchteDaneben(belege: readonly GeladenerBeleg[], q: Db | Tx, ohne?: string): Promise<GeladenerBeleg[]> {
  const summen = [...new Set(belege.flatMap((b) => [...b.betraege, ...b.ueberweisungen.map((u) => u.betrag)]))];
  if (summen.length === 0) return [];
  const da = new Set(belege.map((b) => b.id));
  const rows = await zeilen(and(GEBUCHT, inArray(d.gross, summen))!, q);
  return geladen(
    rows.filter((r) => !da.has(r.id)),
    ohne,
    q,
  );
}

/** Ist dieselbe Rechnung schon als anderer Beleg gebucht, etwa aus der E-Mail neben dem Foto? */
export async function alsAndererBelegGebucht(id: string, q: Db | Tx): Promise<boolean> {
  const [beleg] = await geladen(await zeilen(eq(d.id, id), q), undefined, q, true);
  if (!beleg) return false;
  const summen = [...beleg.betraege, ...beleg.ueberweisungen.map((u) => u.betrag)];
  const gebuchte = await geladen(await zeilen(and(eq(d.status, "gebucht"), sql`not ${STORNIERT}`, inArray(d.gross, summen))!, q), undefined, q, true);
  return gebuchte.some((x) => gleicheRechnung(x, beleg));
}
