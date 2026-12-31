import { addDays, type Cents, datumText, formatEuro } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { today } from "../../today.ts";
import { openAmount, vorabBetrag, vorabEmpfaenger } from "../bank/index.ts";
import { nameZumVergleich } from "../belege/index.ts";
import { belegnummer, ohneZahlung, ueberweisungenJeBeleg } from "./posten.ts";
import type { Gesucht, Spur } from "./schon-bezahlt.ts";

/*
 * Dieselbe Rechnung als zweiter Beleg, gebucht oder nicht: noch einmal hochgeladen, fotografiert oder nach einem Storno neu
 * erfasst. Ist der andere schon bezahlt oder steht er auch in der Liste, geht die zweite Zahlung nur nach einer Rückfrage hinaus.
 */

/** So nah beieinander ist ein Beleg ohne Nummer über denselben Betrag wohl derselbe, sonst eher der des nächsten Monats */
const NAHE_TAGE = 10;
/** Ohne Datum am Beleg zählt eine Zahlung so lange */
const ZAHLUNG_TAGE = 90;

interface Paar extends Record<string, unknown> {
  key: string;
  id: string;
  nummer: string;
  name: string;
  brutto: string;
  gebucht: boolean;
  storniert: boolean;
  /** Bar, privat oder mit Karte bezahlt */
  anders: boolean;
  abbuchung: boolean;
  /** Es sprechen nur IBAN und Betrag dafür */
  schwach: boolean;
  tag: string | null;
  betrag: string | null;
}

/** Erste Zahlung zum Beleg im Bankabgleich */
const ERSTE_ZAHLUNG = sql`(
  select a.document_id, x.booking_date as tag, -a.amount as betrag from allocations a join bank_transactions x on x.id = a.transaction_id
   where a.document_id = p.id and a.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = a.id)
   order by x.booking_date limit 1)`;

/**
 * Paare, die nach derselben Rechnung aussehen (dieselbe Datei gibt es nur einmal): dieselbe Nummer, oder ohne Nummer oder nach einem Storno derselbe Betrag
 * am selben Tag, je bei demselben Lieferanten oder derselben IBAN; ohne Nummer auch derselbe Betrag an dieselbe IBAN in kurzer Zeit
 */
async function paare(belege: readonly Gesucht[]): Promise<Paar[]> {
  const ziele = JSON.stringify(belege.map((z) => ({ key: z.key, id: z.beleg!.documentId, iban: z.iban })));
  return db.execute<Paar>(sql`
    with ziel as (select * from jsonb_to_recordset(${ziele}::text::jsonb) as z(key text, id uuid, iban text)),
    roh as (
      select documents.id, ${vorabBetrag} as gross, ${vorabEmpfaenger} as supplier_name, documents.document_date, documents.payment, documents.supplier_contact_id,
             documents.invoice_number, documents.status = 'gebucht' as gebucht,
             exists (select 1 from openbuch_beleg_zahlungsangaben g where g.document_id = documents.id and g.abbuchung) as abbuchung
        from documents
       where documents.status = 'gebucht' or exists (select 1 from openbuch_ueberweisungen u where u.document_id = documents.id and u.art = 'beleg')
          or exists (select 1 from openbuch_beleg_zahlungsangaben g where g.document_id = documents.id and g.abbuchung)),
    d as (
      select d.*, ${nameZumVergleich(sql`d.supplier_name`)} as name, ${belegnummer} as nummer,
             exists (select 1 from document_cancellations c where c.document_id = d.id) as storniert
        from roh d where d.gross > 0),
    paar as (
      select z.key, z.iban, n.name as neuer_name, n.id as neu, n.supplier_contact_id as neuer_kontakt, x.*,
             x.nummer = n.nummer and n.nummer <> '' as gleiche_nummer, x.document_date = n.document_date as gleicher_tag
        from ziel z
        join d n on n.id = z.id
        join d x on x.id <> n.id
         and ((x.nummer = n.nummer and n.nummer <> '')
           or (x.gross = n.gross and (x.nummer = '' or n.nummer = '' or (x.storniert and x.document_date = n.document_date))
             and coalesce(abs(x.document_date - n.document_date), 0) <= ${NAHE_TAGE}))),
    p as (
      select paar.*,
             haben_openbuch_kontakt(id, supplier_contact_id) = haben_openbuch_kontakt(neu, neuer_kontakt) or (name <> '' and name = neuer_name) as gleicher_name,
             exists (select 1 from sepa_transfer_items i where i.document_id = paar.id and i.creditor_iban = paar.iban)
               or exists (select 1 from ziel z where z.id = paar.id and z.iban = paar.iban) as gleiche_iban
        from paar)
    select p.key, p.id, p.invoice_number as nummer, p.supplier_name as name, p.gross as brutto, p.gebucht, p.storniert, p.payment <> 'bank' and not p.storniert as anders,
           p.abbuchung, not (p.gleiche_nummer or coalesce(p.gleicher_tag, false)) as schwach, z.tag, z.betrag
      from p left join lateral ${ERSTE_ZAHLUNG} z on true
     where p.gleiche_iban or (p.gleicher_name and (p.gleiche_nummer or p.gleicher_tag))
     order by schwach`);
}

/** Belege, die wie ein anderer aussehen, der bezahlt ist, abgebucht wird oder auch in der Liste steht; je Zeile der deutlichste */
export async function gleicheBelege(zeilen: readonly Gesucht[], now: Date, ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const belege = zeilen.filter((z) => z.beleg);
  if (belege.length === 0) return new Map();
  const gefunden = await paare(belege);
  if (gefunden.length === 0) return new Map();
  const jeBeleg = await ueberweisungenJeBeleg(
    [...new Set(gefunden.map((p) => p.id))].map((id) => ({ id, iban: null })),
    db,
    ohne,
  );
  const seit = addDays(today(now), -ZAHLUNG_TAGE);
  const inDerListe = new Set(belege.map((z) => z.beleg!.documentId));

  /** Womit der andere Beleg bezahlt ist; null, solange nichts darauf hindeutet */
  async function bezahltMit(p: Paar): Promise<string | null> {
    const erste = (jeBeleg.get(p.id) ?? []).filter((x) => !ohneZahlung(x)).at(-1);
    const zahlung = (betrag: Cents, tag: string) => `${formatEuro(betrag)} am ${datumText(tag)}`;
    if (erste)
      return p.schwach && today(erste.erzeugtAm) < seit
        ? null
        : `zu dem schon eine Überweisung hinausging: ${zahlung(erste.betrag, today(erste.erzeugtAm))} an ${erste.empfaenger}`;
    if (p.storniert || (p.schwach && p.tag !== null && p.tag < seit)) return null;
    if (p.tag !== null) return `zu dem schon eine Zahlung da ist: ${zahlung(Number(p.betrag), p.tag)}`;
    if (p.anders || (p.gebucht && (await openAmount(p.id)) < Number(p.brutto))) return "zu dem schon eine Zahlung da ist";
    return p.abbuchung ? "den der Lieferant abbucht" : null;
  }

  const spuren = new Map<string, Spur[]>();
  for (const { key, beleg } of belege) {
    // Den stornierten, den dieser Beleg ersetzt, zählt OpenBuch schon als unterwegs (posten.ts)
    const eigene = gefunden.filter((p) => p.key === key && !(p.storniert && beleg!.unterwegs > 0));
    const mitZahlung = await Promise.all(eigene.map(async (p) => ({ p, grund: await bezahltMit(p) })));
    const daneben = eigene.find((p) => !p.storniert && inDerListe.has(p.id));
    const treffer = mitZahlung.find((x) => x.grund !== null) ?? (daneben && { p: daneben, grund: "der auch in dieser Liste steht" });
    if (!treffer) continue;
    const { p, grund } = treffer;
    const name = `${p.storniert ? "stornierte " : ""}Beleg ${p.nummer || `ohne Nummer${p.name && ` von ${p.name}`}`}`;
    spuren.set(key, [{ text: `Sieht aus wie der ${name}, ${grund}`, fragen: true }]);
  }
  return spuren;
}
