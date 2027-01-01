import { addDays, type BelegZurZahlung, type Cents, compactIban, gleicheRechnung, nummerImZweck, parseSkontoTerms, roundHalfAwayFromZero } from "@haben/core";
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { ZURUECKGEGEBEN, ZUORDNUNG_GILT } from "../../../db/bank-rueckgabe.ts";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import { inVorlageSql } from "../../../db/vorlagegrundlage.ts";
import { today } from "../../../today.ts";
import { unter } from "../auto-umsaetze.ts";
import { paidByTarget } from "../../rechnungen/index.ts";
import { type DocumentPayee, documentPayees, ibanDecisions, payeeIbans } from "../document-payees.ts";
import { mitVertragsnummer, vergleichbar } from "./vertragsnummer.ts";
import { vorabBetrag, vorabEmpfaenger } from "./vorab.ts";

/*
 * Belege, auf die eine Zahlung warten kann, so wie die Regel sie braucht (zahlung-zum-beleg.ts in @haben/core): ungebuchte, offene
 * gebuchte und erledigte, deren Überweisung einem anderen Beleg derselben Rechnung zugutekommt, dazu jede Überweisung aus OpenBuch.
 * Nennt eine Abbuchung einen schon bezahlten, kommt auch er dazu: Das Geld ging ein zweites Mal ab.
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

/** So lange nach der Fälligkeit, ohne eine nach dem Belegdatum, sprechen Name und Betrag allein noch für einen Beleg */
const FRIST_TAGE = 30;
/** So lange nach der Fälligkeit, ohne eine nach dem Belegdatum, zieht ein Lieferant eine Rechnung noch ein; die nächste Monatsrate kommt später */
const EINZUG_TAGE = 14;
/** Ein Leistungszeitraum ab so vielen Tagen umfasst mehrere Monate */
const MEHRERE_MONATE_TAGE = 45;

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

/** Für den Lieferanten läuft ein Dauerbeleg über diesen Betrag oder mit dieser Nummer, auch wenn der Beleg nicht daraus entstand */
const DAUERBELEG = sql<boolean>`exists (select 1 from recurring_documents r where r.status = 'aktiv'
  and (r.supplier_contact_id = documents.supplier_contact_id or lower(btrim(r.supplier_name)) = lower(btrim(documents.supplier_name)))
  and ((documents.invoice_number <> '' and ${vergleichbar("r.reference")} = ${vergleichbar("documents.invoice_number")})
    or (select sum((x ->> 'net')::bigint + (x ->> 'tax')::bigint) from jsonb_array_elements(r.amounts) x) = documents.gross))`;

/** Vorbereitete Überweisung zum Beleg, die neueste zuerst */
const vorbereitet = (spalte: "iban" | "zweck", nurOffene = false) =>
  sql<string | null>`(select u.${sql.raw(spalte)} from openbuch_ueberweisungen u where u.document_id = ${BELEG_ID} and u.art = 'beleg'
    ${nurOffene ? sql`and u.status = 'vorbereitet'` : sql``} order by u.created_at desc limit 1)`;

function zeilen(bedingung: SQL, q: Db | Tx) {
  return q
    .select({
      ...{ id: d.id, nummer: d.invoiceNumber, name: vorabEmpfaenger, datum: d.documentDate, hochgeladen: d.uploadedAt, betrag: vorabBetrag },
      ...{ faellig: d.dueDate, bezahltAm: d.paidAt, zahlweg: d.payment },
      gebucht: sql<boolean>`${d.status} = 'gebucht'`,
      erledigt: ERLEDIGT,
      laufend: sql<boolean>`coalesce(${d.serviceTo} - ${d.serviceFrom} >= ${sql.raw(String(MEHRERE_MONATE_TAGE))}, false) or ${DAUERBELEG}`,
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

/**
 * Gläubiger-IDs, mit denen der Lieferant dieser Belege schon eingezogen hat. Zog dieselbe auch für andere ein, gehört sie einem
 * Zahlungsdienst und sagt nichts darüber, wer das Geld bekam.
 */
async function glaeubigerJeBeleg(ids: readonly string[], q: Db | Tx): Promise<Map<string, string[]>> {
  const rows = await q.execute<{ beleg: string; ids: string[] }>(sql`
    with einzug as (
      select distinct g.glaeubiger_id as kennung, haben_openbuch_kontakt(d.id, d.supplier_contact_id) as kontakt, lower(btrim(d.supplier_name)) as name
        from openbuch_umsatz_glaeubiger g join allocations z on z.transaction_id = g.transaction_id join documents d on d.id = z.document_id
       where ${ZUORDNUNG_GILT} and g.glaeubiger_id in (select o.glaeubiger_id from openbuch_umsatz_glaeubiger o
         where not exists (select 1 from allocations y where y.transaction_id = o.transaction_id and y.document_id is not null)))
    select b.id as beleg, array_agg(distinct e.kennung) as ids
      from jsonb_to_recordset(${JSON.stringify(ids.map((id) => ({ id })))}::text::jsonb) as g(id uuid) join documents b using (id)
      join einzug e on e.kontakt = haben_openbuch_kontakt(b.id, b.supplier_contact_id) or (e.name <> '' and e.name = lower(btrim(b.supplier_name)))
     where not exists (select 1 from einzug x where x.kennung = e.kennung and not (coalesce(x.kontakt = e.kontakt, false) or x.name = e.name))
     group by b.id`);
  return new Map(rows.map((r) => [r.beleg, r.ids]));
}

type Zahlung = NonNullable<BelegZurZahlung["bezahlt"]>[number];

/** Womit diese Belege bezahlt sind, im Bankabgleich, in der Kasse oder anders */
async function zahlungenZu(ids: readonly string[], q: Db | Tx): Promise<Map<string, Zahlung[]>> {
  const rows = await q.execute<{ beleg: string; tag: string; betrag: string; abgang: string }>(sql`
    select z.document_id as beleg, x.booking_date as tag, -z.amount as betrag, x.id as abgang from allocations z join bank_transactions x on x.id = z.transaction_id
     where z.document_id in ${[...ids]} and z.amount < 0 and ${ZUORDNUNG_GILT} order by x.booking_date`);
  const jeBeleg = new Map<string, Zahlung[]>();
  for (const r of rows) jeBeleg.set(r.beleg, [...(jeBeleg.get(r.beleg) ?? []), { tag: r.tag, betrag: Number(r.betrag), abgang: r.abgang }]);
  return jeBeleg;
}

/** `auchBezahlte`: jeder mit seinem ganzen Betrag, gleich was davon bezahlt ist */
async function geladen(rows: Awaited<ReturnType<typeof zeilen>>, ohne: string | undefined, q: Db | Tx, auchBezahlte = false): Promise<GeladenerBeleg[]> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [payees, entscheidungen, vertrag, bezahlt, glaeubiger, ueberweisungen] = [
    await documentPayees(ids, q),
    await ibanDecisions(ids, q),
    await mitVertragsnummer(ids, q),
    await paidByTarget("document_id", ids, q),
    await glaeubigerJeBeleg(ids, q),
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
        ...{ id: r.id, name: r.name, nummer: r.nummer.trim(), gebucht: r.gebucht, erledigt: r.erledigt, datum: r.datum, laufend: r.laufend },
        nummern: nummer && !vertrag.has(r.id) ? [nummer] : [],
        ibans: [...new Set(ibans.flatMap((iban) => compactIban(iban ?? "") || []))],
        glaeubiger: glaeubiger.get(r.id) ?? [],
        ab: r.datum ?? addDays(today(r.hochgeladen), -90),
        frist: addDays(r.faellig ?? r.datum ?? today(r.hochgeladen), EINZUG_TAGE),
        bis: addDays(r.faellig ?? addDays(r.datum ?? today(r.hochgeladen), FRIST_TAGE), FRIST_TAGE),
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

/**
 * Bezahlte gebuchte Belege, die eine dieser Abbuchungen noch einmal bezahlen könnte: derselbe Betrag wie der Beleg oder eine Zahlung
 * dazu, höchstens ein Jahr später. Steht die Nummer auch auf dem Beleg eines anderen Monats, ist es die eines Vertrags.
 */
export async function bezahlteBelegeZu(abgaenge: readonly string[], q: Db | Tx): Promise<{ belege: GeladenerBeleg[]; abgaenge: string[] }> {
  // Jeder Beleg und jede Abbuchung einmal: Über einen Betrag, der oft vorkommt, gäbe es Millionen Paare
  const gemeint = sql`t as (select id, amount, booking_date from bank_transactions where ${unter(sql`id`, abgaenge)} and amount < 0)`;
  const inDerZeit = sql`d.document_date between t.booking_date - 365 and t.booking_date + 90`;
  const gueltig = sql`d.status = 'gebucht' and d.currency = 'EUR' and d.invoice_number <> '' and not exists (select 1 from document_cancellations c where c.document_id = d.id)`;
  const infrage = await q.execute<{ id: string }>(sql`with ${gemeint}
    select d.id from documents d where ${gueltig} and exists (select 1 from t where t.amount = -d.gross and ${inDerZeit})
    union
    select d.id from documents d join allocations z on z.document_id = d.id and ${ZUORDNUNG_GILT}
     where ${gueltig} and exists (select 1 from t where t.amount = z.amount and ${inDerZeit})`);
  if (infrage.length === 0) return { belege: [], abgaenge: [] };
  const ids = infrage.map((r) => r.id);
  const [rows, zahlungen, vertrag] = [await zeilen(inArray(d.id, ids), q), await zahlungenZu(ids, q), await mitVertragsnummer(ids, q, { auchSpaeter: true })];
  const offen = await paidByTarget("document_id", ids, q);
  const bezahlte = rows.filter((r) => !vertrag.has(r.id) && (r.zahlweg !== "bank" || r.betrag + (offen.get(r.id) ?? 0) <= 0));
  const belege = (await geladen(bezahlte, undefined, q, true)).map((b) => {
    const r = bezahlte.find((x) => x.id === b.id)!;
    const teile = zahlungen.get(b.id) ?? [];
    return { ...b, betraege: [], bezahlt: [...teile, { tag: teile.at(-1)?.tag ?? r.bezahltAm ?? b.ab, betrag: r.betrag }] };
  });
  if (belege.length === 0) return { belege: [], abgaenge: [] };
  const bezahlteIds = belege.map((b) => b.id);
  const nochEinmal = await q.execute<{ id: string }>(sql`with ${gemeint}
    select t.id from t where exists (select 1 from documents d where ${unter(sql`d.id`, bezahlteIds)} and d.gross = -t.amount and ${inDerZeit})
    union
    select t.id from t where exists (select 1 from allocations z join documents d on d.id = z.document_id
      where ${unter(sql`d.id`, bezahlteIds)} and z.amount = t.amount and ${ZUORDNUNG_GILT} and ${inDerZeit})`);
  return { belege, abgaenge: nochEinmal.map((r) => r.id) };
}

/** Ist dieselbe Rechnung schon als anderer Beleg gebucht, etwa aus der E-Mail neben dem Foto? */
export async function alsAndererBelegGebucht(id: string, q: Db | Tx): Promise<boolean> {
  const [beleg] = await geladen(await zeilen(eq(d.id, id), q), undefined, q, true);
  if (!beleg) return false;
  const summen = [...beleg.betraege, ...beleg.ueberweisungen.map((u) => u.betrag)];
  const gebuchte = await geladen(await zeilen(and(eq(d.status, "gebucht"), sql`not ${STORNIERT}`, inArray(d.gross, summen))!, q), undefined, q, true);
  return gebuchte.some((x) => gleicheRechnung(x, beleg));
}
