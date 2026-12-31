import { addDays, datumText, formatEuro, ohneUnsichtbares } from "@haben/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { type AuftragStand, zahlungsauftraege as a, zahlungsauftragSchritte as s } from "../../db/openbuch/zahlungsauftraege.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { openAmount } from "../bank/index.ts";
import { nameZumVergleich } from "../belege/index.ts";
import { vermerkteFreie } from "./erledigt.ts";
import { belegnummer, nichtAus, ohneZahlung, ueberweisungenJeBeleg, ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";
import type { Belegangaben, Zahlungszeile } from "./zeile.ts";

/*
 * Was dafür spricht, dass eine offene Zahlung schon bezahlt ist, ohne dass OpenBuch es sicher weiß: dieselbe Überweisung noch
 * einmal, eine Abbuchung, die niemand zugeordnet hat, ein Dauerauftrag, ein Beleg, der wie ein anderer aussieht. Ein Hinweis
 * mit `fragen` lässt die Zahlung nur hinaus, wenn die Person ihn bestätigt (plan.ts).
 */

export interface Spur {
  text: string;
  fragen: boolean;
}

export type Gesucht = Pick<Zahlungszeile, "key" | "art" | "iban" | "betrag" | "zweck" | "seit"> & {
  beleg?: Pick<Belegangaben, "documentId" | "offen" | "unterwegs"> | null;
  nummer?: string;
};

/** So lange danach fällt dieselbe Überweisung noch auf; später ist sie eher die nächste */
export const GLEICHE_TAGE = 10;

const norm = (text: string) =>
  ohneUnsichtbares(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

type Andere = Pick<UeberweisungPosten, "art" | "iban" | "betrag" | "zweck">;

/** Eine freie Überweisung sagt nicht, wofür sie ist; Belege, Löhne und Steuern sind dagegen je eine Schuld */
const ohneSchuld = ({ art }: Pick<Gesucht, "art">) => art === "frei" || art === "eigen";
const vergleichbar = (z: Gesucht, p: Andere) => p.iban === z.iban && p.betrag === z.betrag && (ohneSchuld(z) || ohneSchuld(p));

/** Nennt die andere Überweisung denselben Zweck oder die Rechnungsnummer des Belegs? */
function gleicherZweck(z: Gesucht, p: Andere): boolean {
  const nummer = norm(z.nummer ?? "");
  return z.art === "beleg" ? nummer.length > 2 && norm(p.zweck).includes(nummer) : norm(p.zweck) === norm(z.zweck);
}

/** Dieselbe Zahlung in der Liste, in einer Datei oder einem Auftrag der letzten Tage oder als überwiesen vermerkt */
async function gleiche(zeilen: readonly Gesucht[], heute: string, ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const ibans = [...new Set(zeilen.map((z) => z.iban!))];
  const seit = addDays(heute, -GLEICHE_TAGE);
  const [posten, vermerkte] = await Promise.all([
    ueberweisungPosten(sql`u.iban in ${ibans} and greatest(u.ausfuehrung, (t.created_at at time zone 'Europe/Berlin')::date) >= ${seit} and ${nichtAus(ohne)}`),
    vermerkteFreie(ibans, seit),
  ]);
  const erzeugt = [
    ...posten.filter((p) => !ohneZahlung(p) && (!p.lohn || sichtDerAnfrage()("lohn"))),
    ...vermerkte.map((v) => ({ ...v, art: "frei" as const })),
  ];
  return new Map(
    zeilen.map((z) => {
      const doppelt = zeilen.find((x) => x.key !== z.key && vergleichbar(z, x as Andere) && gleicherZweck(z, x as Andere));
      const davor = erzeugt.filter((p) => vergleichbar(z, p));
      const [frueher = davor[0]] = davor.filter((p) => gleicherZweck(z, p));
      return [
        z.key,
        [
          ...(doppelt ? [{ text: "Steht zweimal in dieser Liste: gleiche IBAN, gleicher Betrag, gleicher Zweck", fragen: true }] : []),
          ...(frueher
            ? [
                {
                  text: `Am ${datumText(today(frueher.erzeugtAm))} gab es schon eine Überweisung über denselben Betrag an diese IBAN`,
                  fragen: gleicherZweck(z, frueher),
                },
              ]
            : []),
        ],
      ];
    }),
  );
}

/** Abgegangen, ohne die Referenz einer Überweisung aus OpenBuch zu nennen; `x` ist der Umsatz */
const OHNE_REFERENZ = sql`coalesce(x.end_to_end_id, '') not like 'HABEN-%' and x.purpose not like '%HABEN-%'
  and not haben_bank_neutralized(x.id) and not haben_bank_duplicate(x.id)
  and not coalesce((select h.ausgeblendet from openbuch_umsatz_ausgeblendet h where h.transaction_id = x.id order by h.lfd desc limit 1), false)`;
const ZUGEORDNET = sql`exists (select 1 from allocations y where y.transaction_id = x.id and y.reverses_id is null
  and not exists (select 1 from allocations r where r.reverses_id = y.id))`;
export const NICHT_ZUGEORDNET = sql`${OHNE_REFERENZ} and not ${ZUGEORDNET}`;

/**
 * Abbuchungen an dieselbe IBAN über denselben Betrag, etwa mit dem GiroCode bezahlt, gebucht oder vorgemerkt. Zugeordnete zählen
 * bei Belegen, Löhnen und Steuern schon als bezahlt; eine freie Überweisung erfährt davon nichts.
 */
async function abbuchungen(zeilen: readonly Gesucht[]): Promise<Map<string, Spur[]>> {
  const ziele = zeilen.flatMap((z) =>
    [...new Set([z.betrag, z.beleg?.offen ?? z.betrag])].map((summe) => ({ key: z.key, iban: z.iban, summe, seit: z.seit, frei: ohneSchuld(z) })),
  );
  const rows = await db.execute<{ key: string; summe: string; tag: string | null; vorgemerkt: boolean }>(sql`
    select z.key, z.summe, x.tag, x.vorgemerkt
      from jsonb_to_recordset(${JSON.stringify(ziele)}::text::jsonb) as z(key text, iban text, summe bigint, seit date, frei boolean)
      cross join lateral (
        select x.booking_date as tag, false as vorgemerkt from bank_transactions x
         where x.amount = -z.summe and x.booking_date >= z.seit and replace(coalesce(x.counterparty_iban, ''), ' ', '') = z.iban
           and ${OHNE_REFERENZ} and (z.frei or not ${ZUGEORDNET})
        union all
        select v.booking_date, true from bank_pending_transactions v
         where v.amount = -z.summe and coalesce(v.booking_date, z.seit) >= z.seit and replace(coalesce(v.pending_counterparty_iban, ''), ' ', '') = z.iban
           and v.pending_purpose not like '%HABEN-%'
         limit 1) x`);
  return new Map(
    rows.map((r) => [
      r.key,
      [
        {
          text: r.vorgemerkt
            ? `Die Bank hat eine Abbuchung über ${formatEuro(Number(r.summe))} an diese IBAN vorgemerkt`
            : `Am ${datumText(r.tag!)} sind schon ${formatEuro(Number(r.summe))} an diese IBAN abgegangen`,
          fragen: true,
        },
      ],
    ]),
  );
}

const LAEUFT: AuftragStand[] = ["vorbereitet", "gesendet", "abgleich", "tan", "angenommen", "unklar", "ausgefuehrt"];
const GELOESCHT: AuftragStand[] = ["angenommen", "ausgefuehrt"];

/** Daueraufträge über denselben Betrag an dieselbe IBAN, die OpenBuch eingerichtet und nicht wieder gelöscht hat */
async function dauerauftraege(zeilen: readonly Gesucht[], heute: string): Promise<Map<string, Spur[]>> {
  const rows = await db
    .selectDistinctOn([a.id], { auftrag: a, stand: s.stand })
    .from(a)
    .innerJoin(s, eq(s.auftragId, a.id))
    .where(and(inArray(a.art, ["dauerauftrag", "dauerauftrag_loeschen"]), inArray(sql`${a.dauerauftrag} ->> 'iban'`, [...new Set(zeilen.map((z) => z.iban!))])))
    .orderBy(a.id, desc(s.nr));
  const spuren = new Map<string, Spur[]>();
  for (const z of zeilen) {
    const gleich = rows.filter(
      ({ auftrag: x }) => x.dauerauftrag!.iban === z.iban && x.summe === z.betrag && (!x.dauerauftrag!.lohn || sichtDerAnfrage()("lohn")),
    );
    const neue = gleich.filter(({ auftrag: x, stand }) => x.art === "dauerauftrag" && LAEUFT.includes(stand) && (x.dauerauftrag!.plan.bis ?? heute) >= heute);
    const weg = gleich.filter(({ auftrag: x, stand }) => x.art === "dauerauftrag_loeschen" && GELOESCHT.includes(stand));
    const laeuft = neue.sort((x, y) => x.auftrag.createdAt.getTime() - y.auftrag.createdAt.getTime()).slice(weg.length)[0];
    if (laeuft)
      spuren.set(z.key, [
        { text: `Ein Dauerauftrag überweist denselben Betrag an diese IBAN, ab dem ${datumText(laeuft.auftrag.dauerauftrag!.plan.ab)}`, fragen: false },
      ]);
  }
  return spuren;
}

/**
 * Belege, die wie ein anderer aussehen, zu dem schon Geld floss: ein stornierter mit gleichem Betrag und Datum, auch wenn die
 * neue Rechnungsnummer anders lautet, oder ein zweites Mal hochgeladen mit derselben Nummer. Lieferant oder IBAN sind gleich.
 */
async function gleicheBelege(zeilen: readonly Gesucht[], ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const belege = zeilen.filter((z) => z.beleg);
  if (belege.length === 0) return new Map();
  const ziele = JSON.stringify(belege.map((z) => ({ key: z.key, id: z.beleg!.documentId, iban: z.iban })));
  const paare = await db.execute<{ key: string; id: string; nummer: string; storniert: boolean; brutto: string; bezahlt: boolean }>(sql`
    with d as (
      select d.id, d.gross, d.document_date, d.payment, d.supplier_contact_id, d.invoice_number, ${nameZumVergleich(sql`d.supplier_name`)} as name,
             ${belegnummer} as nummer,
             exists (select 1 from document_cancellations c where c.document_id = d.id) as storniert
        from (select x.id, case when x.status = 'gebucht' then x.gross else coalesce(nullif(x.gross, 0), x.stated_gross, 0) end as gross, x.document_date, x.payment,
                     x.supplier_contact_id, x.invoice_number, x.supplier_name, x.status
                from documents x
               where x.status = 'gebucht' or exists (select 1 from openbuch_ueberweisungen u where u.document_id = x.id and u.art = 'beleg')) d
       where d.gross > 0),
    paar as (
      select z.key, z.iban, n.id as neu, n.name as neuer_name, n.supplier_contact_id as neuer_kontakt, x.*
        from jsonb_to_recordset(${ziele}::text::jsonb) as z(key text, id uuid, iban text)
        join d n on n.id = z.id
        join d x on x.id <> n.id
         and ((x.gross = n.gross and x.document_date = n.document_date and (x.storniert or x.nummer = '' or n.nummer = '')) or (x.nummer = n.nummer and n.nummer <> '')))
    select p.key, p.id, coalesce(p.invoice_number, '') as nummer, p.storniert, p.gross as brutto, p.payment <> 'bank' and not p.storniert as bezahlt
      from paar p
     where haben_openbuch_kontakt(p.id, p.supplier_contact_id) = haben_openbuch_kontakt(p.neu, p.neuer_kontakt) or (p.name <> '' and p.name = p.neuer_name)
        or exists (select 1 from sepa_transfer_items i where i.document_id = p.id and i.creditor_iban = p.iban)`);
  if (paare.length === 0) return new Map();
  const jeBeleg = await ueberweisungenJeBeleg(
    [...new Set(paare.map((p) => p.id))].map((id) => ({ id, iban: null })),
    db,
    ohne,
  );
  const spuren = new Map<string, Spur[]>();
  for (const { key, id, nummer, storniert, brutto, bezahlt } of paare) {
    // Was OpenBuch als dieselbe Rechnung erkennt, zählt schon als unterwegs (posten.ts)
    if (spuren.has(key) || belege.find((z) => z.key === key)!.beleg!.unterwegs > 0) continue;
    const ueberwiesen = (jeBeleg.get(id) ?? []).some((p) => !ohneZahlung(p));
    if (!ueberwiesen && !bezahlt && (storniert || (await openAmount(id)) >= Number(brutto))) continue;
    const text = `Sieht aus wie der ${storniert ? "stornierte " : ""}Beleg ${nummer || "ohne Nummer"}, zu dem schon ${ueberwiesen ? "eine Überweisung hinausging" : "eine Zahlung da ist"}`;
    spuren.set(key, [{ text, fragen: true }]);
  }
  return spuren;
}

/** Alle Spuren je Zeile; `ohne`: so, als gäbe es diesen Auftrag nicht */
export async function schonBezahlt(alle: readonly Gesucht[], now: Date, ohne?: string): Promise<Map<string, Spur[]>> {
  const zeilen = alle.filter((z) => z.iban !== null);
  if (zeilen.length === 0) return new Map();
  const heute = today(now);
  const quellen = await Promise.all([gleicheBelege(zeilen, ohne), gleiche(zeilen, heute, ohne), abbuchungen(zeilen), dauerauftraege(zeilen, heute)]);
  return new Map(zeilen.map(({ key }) => [key, quellen.flatMap((q) => q.get(key) ?? [])]));
}
