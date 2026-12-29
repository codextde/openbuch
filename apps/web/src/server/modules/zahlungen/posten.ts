import type { Cents } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import type { UeberweisungArt } from "../../db/openbuch/zahlungen.ts";
import type { AuftragStand } from "../../db/openbuch/zahlungsauftraege.ts";

/*
 * Die einzelnen Überweisungen aller Dateien: seit OpenBuch in openbuch_ueberweisung_posten, davor nur je Beleg und je
 * Lohnabrechnung. Ob eine ausgeführt ist, sagt der Kontoauszug: Ihre Referenz (EndToEndId) steht dort als Referenz oder im
 * Verwendungszweck. Mehr meldet eine hochgeladene Datei nicht.
 */

export type PostenStand = "erzeugt" | "gefunden" | "nicht_ausgefuehrt";

export interface UeberweisungPosten {
  endToEndId: string;
  transferId: string;
  messageId: string;
  art: UeberweisungArt;
  erzeugtAm: Date;
  ausfuehrung: string;
  betrag: Cents;
  empfaenger: string;
  iban: string;
  bic: string;
  zweck: string;
  notiz: string;
  documentId: string | null;
  payslipId: string | null;
  steuer: string | null;
  nachKontoId: string | null;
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
}

const alle = sql`(
  select end_to_end_id, transfer_id, art, ausfuehrung, betrag, empfaenger, iban, bic, zweck, notiz, document_id, payslip_id, steuer, nach_konto_id
    from openbuch_ueberweisung_posten
  union all
  select i.end_to_end_id, i.transfer_id, 'beleg', t.execution_date, i.amount, i.creditor_name, i.creditor_iban, '', i.remittance, '', i.document_id, null, null, null
    from sepa_transfer_items i join sepa_transfers t on t.id = i.transfer_id
   where not exists (select 1 from openbuch_ueberweisung_posten p where p.end_to_end_id = i.end_to_end_id)
  union all
  select i.end_to_end_id, i.transfer_id, 'lohn', t.execution_date, i.amount, i.creditor_name, i.creditor_iban, '', i.remittance, '', null, i.payslip_id, null, null
    from sepa_payslip_items i join sepa_transfers t on t.id = i.transfer_id
   where not exists (select 1 from openbuch_ueberweisung_posten p where p.end_to_end_id = i.end_to_end_id))`;

type Zeile = Record<string, string | null> & { erzeugt_am: string };

/** Überweisungen nach `bedingung` (Spalten von `u` und `t`), neueste zuerst */
export async function ueberweisungPosten(bedingung: SQL, { limit = 1000, q = db }: { limit?: number; q?: Db | Tx } = {}): Promise<UeberweisungPosten[]> {
  const zeilen = await q.execute<Zeile>(sql`
    select u.*, t.message_id, t.created_at as erzeugt_am, t.bank_account_id, a.name as konto_name,
           b.id as transaction_id, b.booking_date as gebucht_am,
           (exists (select 1 from allocations z where z.transaction_id = b.id and z.reverses_id is null
              and not exists (select 1 from allocations r where r.reverses_id = z.id)))::text as zugeordnet,
           (select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v
             where v.end_to_end_id = u.end_to_end_id order by v.created_at desc limit 1)::text as nicht_ausgefuehrt,
           (select s.stand from openbuch_zahlungsauftraege o join openbuch_zahlungsauftrag_schritte s on s.auftrag_id = o.id
             where o.transfer_id = t.id order by s.nr desc limit 1) as auftrag
      from ${alle} u
      join sepa_transfers t on t.id = u.transfer_id
      join bank_accounts a on a.id = t.bank_account_id
      left join lateral (
        select x.id, x.booking_date from bank_transactions x
         where x.bank_account_id = t.bank_account_id and x.booking_date >= t.created_at::date - 1 and x.amount < 0
           and (x.end_to_end_id = u.end_to_end_id or position(u.end_to_end_id in x.purpose) > 0)
         order by x.booking_date limit 1) b on true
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
    empfaenger: z.empfaenger!,
    iban: z.iban!,
    bic: z.bic!,
    zweck: z.zweck!,
    notiz: z.notiz!,
    documentId: z.document_id!,
    payslipId: z.payslip_id!,
    steuer: z.steuer!,
    nachKontoId: z.nach_konto_id!,
    kontoId: z.bank_account_id!,
    kontoName: z.konto_name!,
    stand: z.transaction_id ? "gefunden" : z.nicht_ausgefuehrt === "true" ? "nicht_ausgefuehrt" : "erzeugt",
    gebuchtAm: z.gebucht_am!,
    transactionId: z.transaction_id!,
    zugeordnet: z.zugeordnet === "true",
    auftrag: z.auftrag as AuftragStand | null,
  }));
}

/**
 * Überweisungen je Beleg, neueste zuerst. Auch die der stornierten Belege, die er ersetzt: Es ist dieselbe Rechnung, und das
 * Geld dafür kann schon unterwegs sein.
 */
export async function ueberweisungenJeBeleg(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, UeberweisungPosten[]>> {
  const jeBeleg = new Map<string, UeberweisungPosten[]>();
  if (ids.length === 0) return jeBeleg;
  const kette = await q.execute<{ id: string; davor: string }>(sql`
    with recursive kette(id, davor) as (
      select id, id from documents where id in ${[...ids]}
      union
      select k.id, d.replaces_document_id from kette k join documents d on d.id = k.davor where d.replaces_document_id is not null)
    select id, davor from kette`);
  for (const p of await ueberweisungPosten(sql`u.document_id in ${kette.map((k) => k.davor)}`, { q })) {
    for (const { id } of kette.filter((k) => k.davor === p.documentId)) jeBeleg.set(id, [...(jeBeleg.get(id) ?? []), p]);
  }
  return jeBeleg;
}

export interface UeberwiesenerLohn {
  betrag: Cents;
  /** Die Überweisung gehört zu dieser Abrechnung, nicht zu einer stornierten derselben Person für denselben Monat */
  selbst: boolean;
  /** OpenBuch hat sie an die Bank gesendet oder ist dabei */
  auftrag: boolean;
}

/** Was je Lohnabrechnung schon überwiesen ist, ohne die nie ausgeführten Überweisungen; ohne Überweisung fehlt die Abrechnung */
export async function ueberwieseneLoehne(payslipIds: readonly string[], q: Db | Tx = db): Promise<Map<string, UeberwiesenerLohn>> {
  const loehne = new Map<string, UeberwiesenerLohn>();
  if (payslipIds.length === 0) return loehne;
  const paare = await q.execute<{ id: string; davor: string }>(sql`
    select p.id, d.id as davor from payslips p
      join payslips d on d.employee_id = p.employee_id and d.year = p.year and d.month = p.month
     where p.id in ${[...payslipIds]} and (d.id = p.id or exists (select 1 from payslip_cancellations c where c.payslip_id = d.id))`);
  if (paare.length === 0) return loehne;
  for (const p of await ueberweisungPosten(sql`u.payslip_id in ${paare.map((x) => x.davor)}`, { q })) {
    if (p.stand === "nicht_ausgefuehrt") continue;
    for (const { id } of paare.filter((x) => x.davor === p.payslipId)) {
      const bisher = loehne.get(id) ?? { betrag: 0, selbst: false, auftrag: false };
      loehne.set(id, { betrag: bisher.betrag + p.betrag, selbst: bisher.selbst || p.payslipId === id, auftrag: bisher.auftrag || p.auftrag !== null });
    }
  }
  return loehne;
}

/** Was schon auf dem Weg ist: erzeugt, nicht als „nicht ausgeführt“ vermerkt und im Bankabgleich noch nicht zugeordnet */
export const unterwegs = (posten: readonly UeberweisungPosten[]): Cents =>
  posten.filter((p) => p.stand !== "nicht_ausgefuehrt" && !p.zugeordnet).reduce((summe, p) => summe + p.betrag, 0);

/** Stand eines Belegs, zu dem es Überweisungen gibt: bezahlt, unterwegs und was noch fehlt; sonst null */
export async function belegZahlstand(documentId: string, gesamt: Cents, offen: Cents) {
  const posten = (await ueberweisungenJeBeleg([documentId])).get(documentId) ?? [];
  if (posten.length === 0 || offen <= 0) return null;
  const aufDemWeg = Math.min(unterwegs(posten), offen);
  return {
    gesamt,
    bezahlt: gesamt - offen,
    unterwegs: aufDemWeg,
    rest: offen - aufDemWeg,
    nichtAusgefuehrt: posten.filter((p) => p.stand === "nicht_ausgefuehrt").length,
  };
}
