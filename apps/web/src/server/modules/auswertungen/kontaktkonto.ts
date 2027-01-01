import {
  type Cents,
  type KontoBewegung,
  type Kontokorrent,
  kontokorrent,
  offeneVorgaenge,
  type OffenerVorgang,
  ohneAufgehobene,
  WRITE_OFF_KINDS,
  type WriteOffKind,
  type Zeitraum,
} from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { invoiceKindTitle, texts } from "@haben/dokumente";
import type { KontoSeite } from "../../../lib/konto-auswahl.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { supplierDocuments } from "../belege/index.ts";
import { listInvoicesOfContact, type Person, personenDerRechnungen } from "../rechnungen/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { heutigerKontaktVon } from "../stammdaten/index.ts";
import { gueltigeFassung } from "./payment-history.ts";

/*
 * Kundenkonto und Lieferantenkonto (docs/kontakte.md): Belege, Zahlungen, Skonto, Ausbuchungen und Verrechnungen eines
 * Kontakts mit laufendem Saldo, gelesen aus denselben Tabellen wie die offenen Posten (rechnungen/zahlungsstand.ts). Der
 * Saldo von heute ist deshalb die Summe seiner offenen Posten. Bucht nichts.
 */

export interface Bewegung extends KontoBewegung {
  /** Der Text der Zeile auf einem englischen Blatt */
  textEn: string;
  /** Wohin die Zeile führt */
  ziel: { art: "rechnung" | "beleg"; id: string };
}

export interface Kontaktkonto {
  kontakt: NonNullable<Awaited<ReturnType<typeof heutigerKontaktVon>>>;
  seite: KontoSeite;
  zeitraum: Zeitraum;
  konto: Kontokorrent<Bewegung>;
  /** Am letzten Tag des Zeitraums nicht ausgeglichen; die Summe ist der Saldo */
  offen: OffenerVorgang[];
  /** Am Sammelkontakt, wer wie viel davon schuldet, höchstens für heute; null, wenn der Saldo dem Kontakt selbst gehört */
  empfaenger: Empfaengersaldo[] | null;
  /** So viele archivierte Belege aus einem anderen Programm fehlen: Ihre Zahlungen kennt OpenBuch nicht vollständig */
  archiv: number;
}

/** Eine Person hinter einem Sammelkontakt mit ihrem Teil des Saldos */
export interface Empfaengersaldo extends Omit<Person, "schluessel"> {
  /** Eine ihrer Rechnungen; in der Adresse der Saldenbestätigung steht sie statt ihres Namens */
  rechnungId: string;
  saldo: Cents;
  offen: OffenerVorgang[];
}

type Zahlungszeile = {
  id: string;
  beleg: string;
  datum: string;
  betrag: string;
  quelle: "bank" | "kasse" | "privat" | "posten" | "ausbuchung" | "verrechnung";
  kind: string | null;
  hebt_auf: string | null;
};

const TEXT = {
  bank: ["Zahlung", "Payment"],
  kasse: ["Barzahlung", "Cash payment"],
  privat: ["Privat bezahlt", "Paid privately"],
  posten: ["Zahlung", "Payment"],
  verrechnung: ["Verrechnung", "Offset"],
} as const;
const AUSBUCHUNG_EN: Record<WriteOffKind, string> = {
  skonto: "Cash discount",
  forderungsausfall: "Written off",
  skontoErhalten: "Cash discount",
  nachlassDritter: "Discount by a third party",
  kursdifferenz: "Exchange difference",
};
const ART = { bank: "zahlung", kasse: "zahlung", privat: "zahlung", posten: "zahlung", verrechnung: "verrechnung", ausbuchung: "ausbuchung" } as const;

/** Was Rechnungen bzw. Belege ausgleicht, am Tag, an dem es wirkt; das Vorzeichen ist das des Bankkontos */
async function zahlungen(spalte: "invoice_id" | "document_id", ids: string[], q: Db | Tx): Promise<Zahlungszeile[]> {
  if (ids.length === 0) return [];
  const col = sql.raw(spalte);
  const alle = sql`= any(${sql.param(ids)}::uuid[])`;
  const verrechnungen = sql.raw(spalte === "invoice_id" ? "invoice_settlements" : "document_settlements");
  // Bar bezahlte Belege sind mit dem Buchen bezahlt (sofortBezahlt), später bar oder privat bezahlte stehen in openbuch_belegzahlungen
  const kasse =
    spalte === "invoice_id"
      ? sql`union all select id, invoice_id as beleg, date::text as datum, amount as betrag, 'kasse' as quelle, null as kind, reverses_id as hebt_auf
          from cash_entries where invoice_id ${alle}`
      : sql`union all select id, document_id, date::text, amount, weg, null, reverses_id from openbuch_belegzahlungen where document_id ${alle}`;
  const rows = await q.execute<Zahlungszeile>(sql`
    select a.id, a.${col} as beleg, coalesce(a.date, b.booking_date)::text as datum, a.amount as betrag, 'bank' as quelle, null as kind, a.reverses_id as hebt_auf
      from allocations a join bank_transactions b on b.id = a.transaction_id where a.${col} ${alle}
    union all select id, ${col}, date::text, amount, 'ausbuchung', kind, reverses_id from write_offs where ${col} ${alle}
    union all select id, ${col}, date::text, amount, 'verrechnung', null, reverses_id from ${verrechnungen} where ${col} ${alle}
    ${kasse}`);
  return [...rows];
}

type Posten = { nummer: string; vorgang: string; ziel: Bewegung["ziel"] };

const ausgleich = (zeilen: readonly Zahlungszeile[], posten: ReadonlyMap<string, Posten>): Bewegung[] =>
  ohneAufgehobene(
    zeilen.map(({ id, beleg, datum, betrag, quelle, kind, hebt_auf: hebtAuf }) => {
      const { nummer, vorgang, ziel } = posten.get(beleg)!;
      const [text, textEn] = quelle === "ausbuchung" ? [WRITE_OFF_KINDS[kind as WriteOffKind], AUSBUCHUNG_EN[kind as WriteOffKind]] : TEXT[quelle];
      // Die Bank sieht Geld herein als Plus, das Konto des Kunden als Haben
      return {
        id,
        datum,
        art: ART[quelle],
        text: hebtAuf ? `${text} aufgehoben` : text,
        textEn: hebtAuf ? `${textEn} reversed` : textEn,
        beleg: nummer,
        vorgang,
        ziel,
        betrag: 0 - Number(betrag),
        hebtAuf,
      };
    }),
  ).map(({ hebtAuf: _hebtAuf, ...bewegung }) => bewegung);

/**
 * Was sich miteinander ausgleicht: eine Rechnung mit ihrem Storno und ihrer Ersatzrechnung, auf die ihre Zahlungen übergehen
 * (rechnungen/advance-payment-group.ts). Eine Korrektur bleibt bis zur Verrechnung ein eigener Posten.
 */
async function vorgaenge(rechnungen: readonly { id: string; kind: string; correctsId: string | null }[], q: Db | Tx): Promise<(id: string) => string> {
  const { id, replacesInvoiceId } = schema.invoices;
  const ids = rechnungen.map((r) => r.id);
  const ersetzt = ids.length === 0 ? [] : await q.select({ id, replacesInvoiceId }).from(schema.invoices).where(inArray(id, ids));
  const vorher = new Map([
    ...ersetzt.flatMap((r) => (r.replacesInvoiceId ? [[r.id, r.replacesInvoiceId] as const] : [])),
    ...rechnungen.flatMap((r) => (r.kind === "storno" && r.correctsId ? [[r.id, r.correctsId] as const] : [])),
  ]);
  const erster = (rechnung: string): string => {
    const davor = vorher.get(rechnung);
    return davor ? erster(davor) : rechnung;
  };
  return erster;
}

async function kundenBewegungen(contactId: string, heute: string, q: Db | Tx): Promise<Bewegung[]> {
  const rechnungen = (await listInvoicesOfContact(heute, contactId, q)).filter((r) => r.status === "final");
  const vorgang = await vorgaenge(rechnungen, q);
  const posten = new Map(
    rechnungen.map((r): [string, Posten] => [r.id, { nummer: r.number ?? "", vorgang: vorgang(r.id), ziel: { art: "rechnung", id: r.id } }]),
  );
  const belege = rechnungen.map(
    (r): Bewegung => ({
      ...posten.get(r.id)!,
      beleg: r.number ?? "",
      id: r.id,
      datum: r.issueDate,
      art: "beleg",
      text: invoiceKindTitle(texts("de"), r),
      textEn: invoiceKindTitle(texts("en"), r),
      betrag: r.gross,
    }),
  );
  return [...belege, ...ausgleich(await zahlungen("invoice_id", [...posten.keys()], q), posten)];
}

const RECHNUNG = { text: "Rechnung", textEn: "Invoice" };
const GUTSCHRIFT = { text: "Gutschrift", textEn: "Credit note" };
const STORNO = { text: "Storno", textEn: "Cancellation" };
const PRIVAT = { text: "Privat bezahlt", textEn: "Payment" };
const BAR = { text: "Barzahlung", textEn: "Cash payment" };

async function lieferantenBewegungen(contactId: string, q: Db | Tx): Promise<Bewegung[]> {
  const belege = await supplierDocuments(contactId);
  const posten = new Map(belege.map((d): [string, Posten] => [d.id, { nummer: d.number || d.filename, vorgang: d.id, ziel: { art: "beleg", id: d.id } }]));
  const ausBelegen = belege.flatMap((d): Bewegung[] => {
    const { nummer: beleg, ...rest } = posten.get(d.id)!;
    const eigene = { ...rest, beleg };
    const rechnung: Bewegung = { ...eigene, id: d.id, datum: d.date, art: "beleg", ...(d.gross < 0 ? GUTSCHRIFT : RECHNUNG), betrag: 0 - d.gross };
    // Ohne Umsatz auf dem Geschäftskonto: Der Beleg ist mit dem Buchen bezahlt (docs/belege.md)
    const bezahlt: Bewegung[] =
      d.payment === "bank"
        ? []
        : [{ ...eigene, id: `${d.id}-bezahlt`, datum: d.date, art: "zahlung", ...(d.payment === "privat" ? PRIVAT : BAR), betrag: d.gross }];
    if (!d.cancelledOn) return [rechnung, ...bezahlt];
    return d.payment === "bank" ? [rechnung, { ...rechnung, id: `${d.id}-storno`, datum: d.cancelledOn, ...STORNO, betrag: d.gross }] : [];
  });
  return [...ausBelegen, ...ausgleich(await zahlungen("document_id", [...posten.keys()], q), posten)];
}

async function archivierteBelege(contactId: string, q: Db | Tx): Promise<number> {
  const v = schema.lexofficeVouchers;
  const [row] = await q.execute<{ anzahl: string }>(sql`select count(*) as anzahl from ${v} where ${heutigerKontakt(v.id, v.contactId)} = ${contactId}
    and not exists (select 1 from invoices i where i.lexoffice_voucher_id = ${v.id}) and not exists (select 1 from documents d where d.lexoffice_voucher_id = ${v.id})
    and ${gueltigeFassung("lexoffice_vouchers")}`);
  return Number(row?.anzahl ?? 0);
}

async function empfaengersalden(offen: readonly OffenerVorgang[], kontakt: Kontaktkonto["kontakt"], q: Db | Tx): Promise<Empfaengersaldo[] | null> {
  const personen = await personenDerRechnungen(
    offen.map((v) => v.vorgang),
    kontakt,
    q,
  );
  if (!personen) return null;
  const je = new Map<string, Empfaengersaldo>();
  for (const vorgang of offen) {
    const { schluessel, ...person } = personen.get(vorgang.vorgang)!;
    const zeile: Empfaengersaldo = je.get(schluessel) ?? { rechnungId: vorgang.vorgang, ...person, saldo: 0, offen: [] };
    zeile.saldo += vorgang.offen;
    zeile.offen.push(vorgang);
    je.set(schluessel, zeile);
  }
  return [...je.values()].filter((e) => e.saldo !== 0).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "de"));
}

/** Konto eines Kontakts im Zeitraum, ohne `gewaehlt` das seiner Rolle; null, wenn es den Kontakt nicht gibt */
export async function kontaktkonto(
  contactId: string,
  gewaehlt: KontoSeite | null,
  zeitraum: Zeitraum,
  heute: string,
  q: Db | Tx = db,
): Promise<Kontaktkonto | null> {
  const contact = await heutigerKontaktVon(contactId, q);
  if (!contact) return null;
  const seite = gewaehlt ?? (contact.isSupplier && !contact.isCustomer ? "lieferant" : "kunde");
  const bewegungen = await (seite === "kunde" ? kundenBewegungen(contact.id, heute, q) : lieferantenBewegungen(contact.id, q));
  return {
    kontakt: contact,
    seite,
    zeitraum,
    konto: kontokorrent(bewegungen, zeitraum),
    offen: offeneVorgaenge(bewegungen, zeitraum.bis),
    empfaenger: seite === "kunde" ? await empfaengersalden(offeneVorgaenge(bewegungen, zeitraum.bis > heute ? heute : zeitraum.bis), contact, q) : null,
    archiv: await archivierteBelege(contact.id, q),
  };
}
