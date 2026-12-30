import { type Cents, formatEuro } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import { alsLohnZugeordnet, ZURUECKGEGEBEN } from "../../db/bank-rueckgabe.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import type { UeberweisungArt } from "../../db/openbuch/zahlungen.ts";
import type { AuftragStand } from "../../db/openbuch/zahlungsauftraege.ts";
import { today } from "../../today.ts";
import { nameZumVergleich, ohneUnsichtbaresSql } from "../belege/index.ts";
import { erledigteSchluessel } from "./erledigt.ts";
import { reiseZurueck } from "./reiseerstattung.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Die einzelnen Überweisungen aller Dateien: seit OpenBuch in openbuch_ueberweisung_posten, davor nur je Beleg und je
 * Lohnabrechnung, dazu Beiträge und Lohnsteuer von der Seite Lohn (openbuch_sepa_abgaben, art „lohn“ ohne Abrechnung). Ob eine ausgeführt ist, sagt der Kontoauszug: Ihre Referenz (EndToEndId) steht dort als Referenz oder im
 * Verwendungszweck. Nennt die Bank sie nicht, zählt eine spätere Zuordnung über denselben Betrag zum Beleg oder ein Vermerk.
 */

/** Solange die Transaktion läuft, erzeugt, sendet oder vermerkt niemand sonst eine Überweisung: Zwei Fenster überwiesen sonst doppelt */
export async function nurEineErzeugung(tx: Tx): Promise<void> {
  // Wer die Sperre hält, liest die Liste über weitere Verbindungen; wartende gäben ihre sonst nie frei
  await tx.execute(sql`set local lock_timeout = '20s'`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch_ueberweisungen'))`).catch((error: { cause?: { code?: string } }) => {
    if (error.cause?.code === "55P03") throw new ZahlungError("OpenBuch bearbeitet gerade andere Überweisungen. Versuche es gleich noch einmal.");
    throw error;
  });
  await tx.execute(sql`set local lock_timeout to default`);
}

/**
 * gefunden: über die Referenz im Kontoauszug; ausgefuehrt: über den Betrag oder von Hand vermerkt; zurueck: ausgeführt, aber das
 * Geld kam zurück: die Abbuchung ist gegen die Rückgabe verrechnet, oder die Rückgabe eines Lohns ist dem Lohn zugeordnet,
 * die einer Erstattung der Reise
 */
export type PostenStand = "erzeugt" | "gefunden" | "ausgefuehrt" | "nicht_ausgefuehrt" | "zurueck";

export interface UeberweisungPosten {
  endToEndId: string;
  transferId: string;
  messageId: string;
  art: UeberweisungArt;
  erzeugtAm: Date;
  ausfuehrung: string;
  betrag: Cents;
  /** Vom Rechnungsbetrag abgezogenes Skonto; es gilt mit der Überweisung als erledigt */
  skonto: Cents;
  empfaenger: string;
  iban: string;
  bic: string;
  zweck: string;
  notiz: string;
  documentId: string | null;
  payslipId: string | null;
  steuer: string | null;
  nachKontoId: string | null;
  /** Kontakt der vorbereiteten Überweisung, wenn sie einen hat */
  contactId: string | null;
  /** Reise, deren Kosten sie erstattet */
  reiseId: string | null;
  kontoId: string;
  kontoName: string;
  stand: PostenStand;
  /** Buchungstag der Abbuchung, wenn sie im Kontoauszug steht */
  gebuchtAm: string | null;
  /** Der Umsatz, der sie zeigt */
  transactionId: string | null;
  /** Der Umsatz ist im Bankabgleich zugeordnet; dann zählt die Zahlung schon beim Beleg */
  zugeordnet: boolean;
  /** Letzter Stand des Auftrags, mit dem OpenBuch sie an die Bank gesendet hat; null bei einer Datei zum Hochladen */
  auftrag: AuftragStand | null;
  /** Ein Lohn, Beiträge dazu oder eine freie Überweisung, die zum Lohn gehört: nur mit dem Recht „Lohn“ */
  lohn: boolean;
}

const alle = sql`(
  select end_to_end_id, transfer_id, art, ausfuehrung, betrag, empfaenger, iban, bic, zweck, notiz, document_id, payslip_id, steuer, nach_konto_id,
         ueberweisung_id, art = 'lohn' or lohn as lohn
    from openbuch_ueberweisung_posten
  union all
  select i.end_to_end_id, i.transfer_id, 'beleg', t.execution_date, i.amount, i.creditor_name, i.creditor_iban, '', i.remittance, '', i.document_id, null, null, null, null, false
    from sepa_transfer_items i join sepa_transfers t on t.id = i.transfer_id
   where not exists (select 1 from openbuch_ueberweisung_posten p where p.end_to_end_id = i.end_to_end_id)
  union all
  select i.end_to_end_id, i.transfer_id, 'lohn', t.execution_date, i.amount, i.creditor_name, i.creditor_iban, '', i.remittance, '', null, i.payslip_id, null, null, null, true
    from sepa_payslip_items i join sepa_transfers t on t.id = i.transfer_id
   where not exists (select 1 from openbuch_ueberweisung_posten p where p.end_to_end_id = i.end_to_end_id)
  union all
  select i.end_to_end_id, i.transfer_id, 'lohn', t.execution_date, i.amount, i.creditor_name, i.creditor_iban, '', i.remittance, '', null, null, null, null, null, true
    from openbuch_sepa_abgaben i join sepa_transfers t on t.id = i.transfer_id)`;

/** Bedingung für alles außer dieser Datei bzw. diesem Auftrag */
export const nichtAus = (transferId: string | undefined): SQL => (transferId ? sql`u.transfer_id <> ${transferId}` : sql`true`);

type Zeile = Record<string, string | null> & { erzeugt_am: string };

function standVon(z: Zeile): PostenStand {
  if (z.zurueck === "true" || z.reise_zurueck === "true") return "zurueck";
  if (z.transaction_id) return "gefunden";
  if (z.nicht_ausgefuehrt === "true") return "nicht_ausgefuehrt";
  return z.ausgefuehrt === "true" ? "ausgefuehrt" : "erzeugt";
}

/** Überweisungen nach `bedingung` (Spalten von `u` und `t`), neueste zuerst */
export async function ueberweisungPosten(bedingung: SQL, { limit = 1000, q = db }: { limit?: number; q?: Db | Tx } = {}): Promise<UeberweisungPosten[]> {
  const zeilen = await q.execute<Zeile>(sql`
    select u.*, u.lohn::text as lohn, coalesce(g.ausfuehrung, u.ausfuehrung) as ausfuehrung, t.message_id, t.created_at as erzeugt_am, t.bank_account_id, a.name as konto_name,
           b.id as transaction_id, b.booking_date as gebucht_am,
           (exists (select 1 from allocations z where z.transaction_id = b.id and z.reverses_id is null
              and not exists (select 1 from allocations r where r.reverses_id = z.id)))::text as zugeordnet,
           v.nicht_ausgefuehrt::text, v.ausgefuehrt::text,
           (coalesce(b.zurueck, false) or (u.payslip_id is not null and ${alsLohnZugeordnet(sql`u.end_to_end_id`, 1)} >= u.betrag))::text as zurueck,
           coalesce((select i.skonto from sepa_transfer_items i where i.end_to_end_id = u.end_to_end_id), 0) as skonto,
           (select w.contact_id from openbuch_ueberweisungen w where w.id = u.ueberweisung_id) as contact_id,
           (select r.reise_id from openbuch_reise_ueberweisungen r where r.ueberweisung_id = u.ueberweisung_id) as reise_id,
           ${reiseZurueck}::text as reise_zurueck,
           g.auftrag
      from ${alle} u
      join sepa_transfers t on t.id = u.transfer_id
      join bank_accounts a on a.id = t.bank_account_id
      left join lateral (
        select (array_agg(s.stand order by s.nr desc))[1] as auftrag, max(s.ausfuehrung) as ausfuehrung
          from openbuch_zahlungsauftraege o join openbuch_zahlungsauftrag_schritte s on s.auftrag_id = o.id
         where o.transfer_id = t.id) g on true
      left join lateral (
        select x.id, x.booking_date, haben_bank_neutralized(x.id) as zurueck from bank_transactions x
         where x.bank_account_id = t.bank_account_id and x.booking_date >= t.created_at::date - 1 and x.amount < 0
           and (x.end_to_end_id = u.end_to_end_id or position(u.end_to_end_id in x.purpose) > 0)
           and (not haben_bank_neutralized(x.id) or ${ZURUECKGEGEBEN})
         order by haben_bank_neutralized(x.id), x.booking_date limit 1) b on true
      left join lateral (
        select x.nicht_ausgefuehrt, x.ausgefuehrt from openbuch_ueberweisung_vermerke x
         where x.end_to_end_id = u.end_to_end_id order by x.created_at desc limit 1) v on true
     where ${bedingung}
     order by t.created_at desc, u.ausfuehrung, u.empfaenger
     limit ${limit}`);
  return zeilen.map((z) => ({
    endToEndId: z.end_to_end_id!,
    transferId: z.transfer_id!,
    messageId: z.message_id!,
    art: z.art as UeberweisungArt,
    erzeugtAm: new Date(z.erzeugt_am),
    ausfuehrung: z.ausfuehrung!,
    betrag: Number(z.betrag),
    skonto: Number(z.skonto),
    empfaenger: z.empfaenger!,
    iban: z.iban!,
    bic: z.bic!,
    zweck: z.zweck!,
    notiz: z.notiz!,
    documentId: z.document_id!,
    payslipId: z.payslip_id!,
    steuer: z.steuer!,
    nachKontoId: z.nach_konto_id!,
    contactId: z.contact_id!,
    reiseId: z.reise_id!,
    kontoId: z.bank_account_id!,
    kontoName: z.konto_name!,
    stand: standVon(z),
    gebuchtAm: z.gebucht_am!,
    transactionId: z.transaction_id!,
    zugeordnet: z.zugeordnet === "true",
    auftrag: z.auftrag as AuftragStand | null,
    lohn: z.lohn === "true",
  }));
}

interface Belegzuordnung {
  documentId: string;
  kontoId: string;
  betrag: Cents;
  tag: string;
  am: Date;
}

/** Abbuchungen ohne Referenz einer Überweisung, die im Bankabgleich diesen Belegen zugeordnet sind, älteste zuerst */
async function zuordnungenOhneReferenz(ids: readonly string[], q: Db | Tx): Promise<Belegzuordnung[]> {
  const rows = await q.execute<{ document_id: string; konto: string; betrag: string; tag: string; am: string }>(sql`
    select z.document_id, x.bank_account_id as konto, -z.amount as betrag, x.booking_date as tag, z.created_at as am
      from allocations z join bank_transactions x on x.id = z.transaction_id
     where z.document_id in ${[...ids]} and z.reverses_id is null and z.amount < 0
       and not exists (select 1 from allocations r where r.reverses_id = z.id)
       and coalesce(x.end_to_end_id, '') not like 'HABEN-%' and x.purpose not like '%HABEN-%'
     order by z.created_at`);
  return rows.map((z) => ({ documentId: z.document_id, kontoId: z.konto, betrag: Number(z.betrag), tag: z.tag, am: new Date(z.am) }));
}

/** Bei der Bank noch nicht freigegeben: Sie kann nichts gebucht haben */
const NOCH_NICHT_BEI_DER_BANK: readonly (AuftragStand | null)[] = ["vorbereitet", "gesendet", "abgleich", "tan"];

/**
 * Nennt der Kontoauszug die Referenz nicht, gilt eine Überweisung als ausgeführt, sobald danach eine Abbuchung über denselben
 * Betrag vom selben Konto dem Beleg zugeordnet ist. Jede Zuordnung zählt für eine Überweisung, die älteste zuerst. Was vor dem
 * Ausführungstag abging, war eine andere Zahlung.
 */
function nachBetragErledigt(posten: readonly UeberweisungPosten[], zuordnungen: readonly Belegzuordnung[]): UeberweisungPosten[] {
  const frei = [...zuordnungen];
  const tage = new Map<string, string>();
  const offen = posten
    .filter((p) => p.stand === "erzeugt" && !NOCH_NICHT_BEI_DER_BANK.includes(p.auftrag))
    .sort((a, b) => a.erzeugtAm.getTime() - b.erzeugtAm.getTime());
  for (const p of offen) {
    const ab = [today(p.erzeugtAm), p.ausfuehrung].sort()[1]!;
    const stelle = frei.findIndex((z) => z.kontoId === p.kontoId && z.betrag === p.betrag && z.am > p.erzeugtAm && z.tag >= ab);
    if (stelle >= 0) tage.set(p.endToEndId, frei.splice(stelle, 1)[0]!.tag);
  }
  return posten.map((p) => {
    const tag = tage.get(p.endToEndId);
    return tag === undefined ? p : { ...p, stand: "ausgefuehrt", gebuchtAm: tag, zugeordnet: true };
  });
}

/** Ein Beleg und, soweit bekannt, die IBAN, an die er bezahlt wird */
export interface Belegziel {
  id: string;
  iban: string | null;
}

/** Rechnungsnummer aus Buchstaben und Ziffern, für Abfragen mit `documents d` */
export const belegnummer = sql`lower(regexp_replace(${ohneUnsichtbaresSql(sql`coalesce(d.invoice_number, '')`)}, '[^[:alnum:]]', '', 'g'))`;

/**
 * Je Beleg er selbst und die stornierten Belege, die er ersetzt: über den Verweis beim Neuerfassen, oder weil jemand dieselbe
 * Rechnung noch einmal hochgeladen hat (gleiche Rechnungsnummer, ohne Nummer gleiches Datum und gleicher Betrag, und derselbe
 * Lieferant oder dieselbe IBAN).
 */
async function belegketten(belege: readonly Belegziel[], q: Db | Tx): Promise<{ id: string; davor: string }[]> {
  const ziele = JSON.stringify(belege.map(({ id, iban }) => ({ id, iban: iban ?? "" })));
  return q.execute<{ id: string; davor: string }>(sql`
    with recursive ziel as (select * from jsonb_to_recordset(${ziele}::text::jsonb) as z(id uuid, iban text)),
    nummern as (
      select d.id, ${belegnummer} as nummer, d.gross, d.document_date,
             ${nameZumVergleich(sql`d.supplier_name`)} as name, haben_openbuch_kontakt(d.id, d.supplier_contact_id) as kontakt
        from documents d
       where d.id in (select id from ziel) or exists (select 1 from document_cancellations c where c.document_id = d.id)),
    kette(id, davor) as (
      select id, id from ziel
      union
      select k.id, v.davor from kette k cross join lateral (
        select d.replaces_document_id as davor from documents d where d.id = k.davor and d.replaces_document_id is not null
        union
        select s.id from nummern n join nummern s on s.id <> n.id and s.nummer = n.nummer
           and (n.nummer <> '' or (s.document_date = n.document_date and s.gross = n.gross))
         where n.id = k.id and k.davor = k.id
           and exists (select 1 from document_cancellations c where c.document_id = s.id)
           and (s.kontakt = n.kontakt or (n.name <> '' and s.name = n.name)
             or exists (select 1 from sepa_transfer_items i join ziel z on z.id = n.id where i.document_id = s.id and i.creditor_iban = z.iban))
      ) v)
    select id, davor from kette`);
}

/**
 * Überweisungen je Beleg, neueste zuerst. Auch die der stornierten Belege, die er ersetzt: Es ist dieselbe Rechnung, und das
 * Geld dafür kann schon unterwegs sein. `ohne`: So, als gäbe es diese Datei oder diesen Auftrag nicht (transfer_id).
 */
export async function ueberweisungenJeBeleg(belege: readonly Belegziel[], q: Db | Tx = db, ohne?: string): Promise<Map<string, UeberweisungPosten[]>> {
  if (belege.length === 0) return new Map();
  const kette = await belegketten(belege, q);
  const alleIds = [...new Set(kette.map((k) => k.davor))];
  const posten = await ueberweisungPosten(sql`u.document_id in ${alleIds} and ${nichtAus(ohne)}`, { q });
  if (posten.length === 0) return new Map();
  const zuordnungen = posten.some((p) => p.stand === "erzeugt") ? await zuordnungenOhneReferenz(alleIds, q) : [];
  return new Map(
    belege.flatMap(({ id }) => {
      const ids = new Set(kette.filter((k) => k.id === id).map((k) => k.davor));
      const eigene = posten.filter((p) => ids.has(p.documentId!));
      return eigene.length === 0
        ? []
        : [
            [
              id,
              nachBetragErledigt(
                eigene,
                zuordnungen.filter((z) => ids.has(z.documentId)),
              ),
            ] as const,
          ];
    }),
  );
}

/** Der Stand der Überweisungen, auch der erst am Beleg erkennbare: Ob eine Zuordnung über denselben Betrag eine erledigt, zeigt der Blick auf alle zum Beleg */
export async function mitStandAmBeleg(posten: readonly UeberweisungPosten[]): Promise<UeberweisungPosten[]> {
  const belege = [...new Set(posten.filter((p) => p.stand === "erzeugt").flatMap((p) => p.documentId ?? []))].map((id) => ({ id, iban: null }));
  const erledigt = new Map([...(await ueberweisungenJeBeleg(belege)).values()].flat().map((p) => [p.endToEndId, p]));
  return posten.map((p) => erledigt.get(p.endToEndId) ?? p);
}

/** Überweisungen zu diesen Referenzen, ohne Lohn (Zeitleiste am Kontakt) */
export async function ueberweisungenZu(referenzen: readonly string[]): Promise<Map<string, UeberweisungPosten>> {
  if (referenzen.length === 0) return new Map();
  const posten = await mitStandAmBeleg(await ueberweisungPosten(sql`u.end_to_end_id in ${[...referenzen]} and u.art <> 'lohn' and not u.lohn`));
  return new Map(posten.map((p) => [p.endToEndId, p]));
}

export interface UeberwiesenerLohn {
  betrag: Cents;
  /** Die Überweisung gehört zu dieser Abrechnung, nicht zu einer stornierten derselben Person für denselben Monat */
  selbst: boolean;
  /** OpenBuch hat sie an die Bank gesendet oder ist dabei */
  auftrag: boolean;
  /** Von Hand „als überwiesen vermerkt“ */
  vermerkt: boolean;
}

/**
 * Was je Lohnabrechnung schon überwiesen oder als überwiesen vermerkt ist, auch zu stornierten Abrechnungen derselben Person
 * für den Monat, ohne die nie ausgeführten Überweisungen; ohne all das fehlt die Abrechnung. `ohne` wie bei den Belegen.
 */
export async function ueberwieseneLoehne(payslipIds: readonly string[], q: Db | Tx = db, ohne?: string): Promise<Map<string, UeberwiesenerLohn>> {
  const loehne = new Map<string, UeberwiesenerLohn>();
  if (payslipIds.length === 0) return loehne;
  const paare = await q.execute<{ id: string; davor: string }>(sql`
    select p.id, d.id as davor from payslips p
      join payslips d on d.employee_id = p.employee_id and d.year = p.year and d.month = p.month
     where p.id in ${[...payslipIds]} and (d.id = p.id or exists (select 1 from payslip_cancellations c where c.payslip_id = d.id))`);
  if (paare.length === 0) return loehne;
  const davor = paare.map((x) => x.davor);
  const vermerkt = await erledigteSchluessel(
    davor.map((id) => `lohn:${id}`),
    q,
  );
  const schon = [
    ...(await ueberweisungPosten(sql`u.payslip_id in ${davor} and ${nichtAus(ohne)}`, { q }))
      .filter((p) => p.stand !== "nicht_ausgefuehrt")
      .map((p) => ({ davor: p.payslipId!, betrag: p.betrag, auftrag: p.auftrag !== null, vermerkt: false })),
    ...[...vermerkt].map(([key, betrag]) => ({ davor: key.slice("lohn:".length), betrag, auftrag: false, vermerkt: true })),
  ];
  for (const s of schon)
    for (const { id } of paare.filter((x) => x.davor === s.davor)) {
      const bisher = loehne.get(id) ?? { betrag: 0, selbst: false, auftrag: false, vermerkt: false };
      loehne.set(id, {
        betrag: bisher.betrag + s.betrag,
        selbst: bisher.selbst || s.davor === id,
        auftrag: bisher.auftrag || s.auftrag,
        vermerkt: bisher.vermerkt || s.vermerkt,
      });
    }
  return loehne;
}

/** Die Bank hat nicht ausgeführt, oder das Geld kam zurück: Zu zahlen ist der Betrag wieder */
export const ohneZahlung = ({ stand }: Pick<UeberweisungPosten, "stand">): boolean => stand === "nicht_ausgefuehrt" || stand === "zurueck";

const laeuft = (p: UeberweisungPosten) => p.stand === "erzeugt" || (p.stand === "gefunden" && !p.zugeordnet);

/**
 * Was schon auf dem Weg ist, samt abgezogenem Skonto: weder als „nicht ausgeführt“ noch als „ausgeführt“ vermerkt und im
 * Bankabgleich noch nicht zugeordnet
 */
export const unterwegs = (posten: readonly UeberweisungPosten[]): Cents => posten.filter(laeuft).reduce((summe, p) => summe + p.betrag + p.skonto, 0);

/** Was davon Aufträge an die Bank überweisen, die noch nicht abgeschlossen sind; bei einer Datei weiß nur die Person, ob sie hochgeladen ist */
export const beauftragterBetrag = (posten: readonly UeberweisungPosten[]): Cents => unterwegs(posten.filter((p) => p.auftrag !== null));
export const auftragLaeuft = (posten: readonly UeberweisungPosten[]): boolean => beauftragterBetrag(posten) > 0;

export const auftragLaeuftText = (betrag: Cents): string =>
  `Dazu läuft schon ein Auftrag an die Bank über ${formatEuro(betrag)}. Verwirf ihn oder kläre ihn unter Überweisungen › An die Bank, sonst ist der Beleg doppelt bezahlt.`;

/** Stand eines Belegs, zu dem es Überweisungen gibt: bezahlt, unterwegs und was noch fehlt; sonst null */
export async function belegZahlstand(documentId: string, gesamt: Cents, offen: Cents) {
  const posten = (await ueberweisungenJeBeleg([{ id: documentId, iban: null }])).get(documentId) ?? [];
  if (posten.length === 0 || offen <= 0) return null;
  const aufDemWeg = Math.min(unterwegs(posten), offen);
  const skonto = Math.min(
    posten.filter(laeuft).reduce((summe, p) => summe + p.skonto, 0),
    aufDemWeg,
  );
  return {
    gesamt,
    bezahlt: gesamt - offen,
    unterwegs: aufDemWeg - skonto,
    skonto,
    rest: offen - aufDemWeg,
    nichtAusgefuehrt: posten.filter(ohneZahlung).length,
  };
}
