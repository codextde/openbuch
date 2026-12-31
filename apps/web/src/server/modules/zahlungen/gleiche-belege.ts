import { addDays, type Cents, datumText, formatEuro, gleicheRechnungsnummer } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { today } from "../../today.ts";
import { mitVertragsnummer, openAmount, vorabBetrag, vorabEmpfaenger } from "../bank/index.ts";
import { nameZumVergleich } from "../belege/index.ts";
import { belegnummer, ohneZahlung, ueberweisungenJeBeleg } from "./posten.ts";
import type { Gesucht, Spur } from "./schon-bezahlt.ts";
import { bestaetigtVerschieden } from "./verschieden.ts";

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
  /** Der Beleg der Zeile und seine Nummer */
  neu: string;
  neue_nummer: string;
  name: string;
  brutto: string;
  gebucht: boolean;
  storniert: boolean;
  /** Bar, privat oder mit Karte bezahlt */
  anders: boolean;
  abbuchung: boolean;
  gleicher_tag: boolean;
  /** Derselbe Betrag in kurzer Zeit; sonst nur die gleiche Nummer */
  nahe: boolean;
  tag: string | null;
  betrag: string | null;
}

/** Erste Zahlung zum Beleg im Bankabgleich */
const ERSTE_ZAHLUNG = sql`(
  select a.document_id, x.booking_date as tag, -a.amount as betrag from allocations a join bank_transactions x on x.id = a.transaction_id
   where a.document_id = p.id and a.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = a.id)
   order by x.booking_date limit 1)`;

/**
 * Paare, die nach derselben Rechnung aussehen könnten (dieselbe Datei gibt es nur einmal), je bei demselben Lieferanten oder derselben
 * IBAN: dieselbe Nummer oder derselbe Betrag in kurzer Zeit. Was davon zählt, entscheidet `aehnlich`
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
             n.invoice_number as neue_nummer, x.document_date = n.document_date as gleicher_tag, x.nummer = n.nummer and n.nummer <> '' as gleiche_nummer,
             x.gross = n.gross and coalesce(abs(x.document_date - n.document_date), 0) <= ${NAHE_TAGE} as nahe
        from ziel z
        join d n on n.id = z.id
        join d x on x.id <> n.id
         and ((x.nummer = n.nummer and n.nummer <> '') or (x.gross = n.gross and coalesce(abs(x.document_date - n.document_date), 0) <= ${NAHE_TAGE}))),
    p as (
      select paar.*,
             haben_openbuch_kontakt(id, supplier_contact_id) = haben_openbuch_kontakt(neu, neuer_kontakt) or (name <> '' and name = neuer_name) as gleicher_name,
             exists (select 1 from sepa_transfer_items i where i.document_id = paar.id and i.creditor_iban = paar.iban)
               or exists (select 1 from ziel z where z.id = paar.id and z.iban = paar.iban)
               or exists (select 1 from allocations a join bank_transactions b on b.id = a.transaction_id where a.document_id = paar.id
                 and replace(coalesce(b.counterparty_iban, ''), ' ', '') = paar.iban) as gleiche_iban
        from paar)
    select p.key, p.neu, p.neue_nummer, p.id, p.invoice_number as nummer, p.supplier_name as name, p.gross as brutto, p.gebucht, p.storniert, p.payment <> 'bank' and not p.storniert as anders,
           p.abbuchung, coalesce(p.gleicher_tag, false) as gleicher_tag, p.nahe, z.tag, z.betrag
      from p left join lateral ${ERSTE_ZAHLUNG} z on true
     where p.gleiche_iban or (p.gleicher_name and (p.gleiche_nummer or p.gleicher_tag))`);
}

/** Gleiche Nummer, auch anders geschrieben, oder ohne Nummer derselbe Betrag; „schwach“, wenn sonst nur die IBAN dafür spricht */
function aehnlich(p: Paar, vertrag: ReadonlySet<string>): (Paar & { schwach: boolean })[] {
  const nummer = (id: string, wert: string) => (vertrag.has(id) ? "" : wert.trim());
  const [eine, andere] = [nummer(p.neu, p.neue_nummer), nummer(p.id, p.nummer)];
  const dieselbeNummer = gleicheRechnungsnummer(eine, andere);
  // Nach einem Storno darf die Nummer berichtigt sein
  const ohneNummer = eine === "" || andere === "" || (p.storniert && p.gleicher_tag);
  return dieselbeNummer || (p.nahe && ohneNummer) ? [{ ...p, schwach: !dieselbeNummer && !p.gleicher_tag }] : [];
}

/** Belege, die wie ein anderer aussehen, der bezahlt ist, abgebucht wird oder auch in der Liste steht; bestätigte Paare fehlen */
export async function gleicheBelege(zeilen: readonly Gesucht[], now: Date, ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const belege = zeilen.filter((z) => z.beleg);
  if (belege.length === 0) return new Map();
  const infrage = await paare(belege);
  if (infrage.length === 0) return new Map();
  const verschieden = await bestaetigtVerschieden(
    belege.map((z) => z.key),
    ohne,
  );
  const vertrag = await mitVertragsnummer([...new Set(infrage.flatMap((p) => [p.neu, p.id]))], db);
  const gefunden = infrage
    .filter((p) => !verschieden(p.key, `beleg:${p.id}`))
    .flatMap((p) => aehnlich(p, vertrag))
    .toSorted((a, b) => Number(a.schwach) - Number(b.schwach));
  const jeBeleg = await ueberweisungenJeBeleg(
    [...new Set(gefunden.map((p) => p.id))].map((id) => ({ id, iban: null })),
    db,
    ohne,
  );
  const seit = addDays(today(now), -ZAHLUNG_TAGE);
  const inDerListe = new Set(belege.map((z) => z.beleg!.documentId));

  /** Womit der andere Beleg bezahlt ist; null, solange nichts darauf hindeutet */
  async function bezahltMit(p: Paar & { schwach: boolean }): Promise<string | null> {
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
    // Mehrere stornierte Vorgänger teilen sich eine Überweisung: Sie steht einmal da
    const genannt = new Map<string, string>();
    const spur = mitZahlung.flatMap(({ p, grund: bezahlt }): Spur[] => {
      const grund = bezahlt ?? (!p.storniert && inDerListe.has(p.id) ? "der auch in dieser Liste steht" : null);
      const name = `${p.storniert ? "stornierte " : ""}Beleg ${p.nummer || `ohne Nummer${p.name && ` von ${p.name}`}`}`;
      if (grund === null) return [];
      const text = (p.storniert && genannt.get(grund)) || `Sieht aus wie der ${name}, ${grund}`;
      if (p.storniert) genannt.set(grund, text);
      return [{ text, fragen: true, paar: { mit: `beleg:${p.id}`, bezahlt: bezahlt !== null } }];
    });
    if (spur.length > 0) spuren.set(key, spur);
  }
  return spuren;
}
