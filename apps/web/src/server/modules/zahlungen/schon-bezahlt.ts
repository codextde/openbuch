import { addDays, type Cents, datumText, formatEuro, ohneUnsichtbares } from "@haben/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { type AuftragStand, zahlungsauftraege as a, zahlungsauftragSchritte as s } from "../../db/openbuch/zahlungsauftraege.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { abbuchungenZuBelegen } from "../bank/index.ts";
import { vermerkteFreie } from "./erledigt.ts";
import { gleicheBelege } from "./gleiche-belege.ts";
import { nichtAus, ohneZahlung, ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";
import { bestaetigtVerschieden, postenSchluessel } from "./verschieden.ts";
import type { Belegangaben, Zahlungszeile } from "./zeile.ts";

/*
 * Was dafür spricht, dass eine offene Zahlung schon bezahlt ist, ohne dass OpenBuch es sicher weiß: dieselbe Überweisung noch
 * einmal, eine Abbuchung, die niemand zugeordnet hat, ein Dauerauftrag, ein Beleg, der wie ein anderer aussieht. Ein Hinweis
 * mit `fragen` lässt die Zahlung nur hinaus, wenn die Person ihn bestätigt (plan.ts).
 */

export interface Spur {
  text: string;
  fragen: boolean;
  /** Schlüssel der Zahlung, die gleich aussieht, und ob sie schon hinausgegangen oder bezahlt ist (verschieden.ts) */
  paar?: { mit: string; bezahlt: boolean };
  /** Umsatz, der als Kategorie gebucht ist und stattdessen zu diesem Beleg umziehen kann */
  umhaengen?: string;
}

export type Gesucht = Pick<Zahlungszeile, "key" | "art" | "iban" | "betrag" | "zweck" | "seit"> & {
  beleg?: Pick<Belegangaben, "documentId" | "nummer" | "offen" | "unterwegs"> | null;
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

/** Nennt die andere Überweisung denselben Zweck oder die Rechnungsnummer des Belegs? Ohne brauchbare Nummer kann sie für ihn sein */
function gleicherZweck(z: Gesucht, p: Andere): boolean {
  if (z.art !== "beleg") return norm(p.zweck) === norm(z.zweck);
  const nummer = norm(z.beleg?.nummer ?? "");
  return nummer.length <= 2 || norm(p.zweck).includes(nummer);
}

/** Dieselbe Zahlung in der Liste, in einer Datei oder einem Auftrag der letzten Tage oder als überwiesen vermerkt */
async function gleiche(zeilen: readonly Gesucht[], heute: string, ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const ibans = [...new Set(zeilen.map((z) => z.iban!))];
  const seit = addDays(heute, -GLEICHE_TAGE);
  const [posten, vermerkte, verschieden] = await Promise.all([
    ueberweisungPosten(sql`u.iban in ${ibans} and greatest(u.ausfuehrung, (t.created_at at time zone 'Europe/Berlin')::date) >= ${seit} and ${nichtAus(ohne)}`),
    vermerkteFreie(ibans, seit),
    bestaetigtVerschieden(
      zeilen.map((z) => z.key),
      ohne,
    ),
  ]);
  const erzeugt = [
    ...posten.filter((p) => !ohneZahlung(p) && (!p.lohn || sichtDerAnfrage()("lohn"))).map((p) => ({ ...p, key: postenSchluessel(p) })),
    ...vermerkte.map((v) => ({ ...v, art: "frei" as const, key: `frei:${v.ueberweisungId}` })),
  ];
  const fruehere = (p: (typeof erzeugt)[number]) => `Am ${datumText(today(p.erzeugtAm))} gab es schon eine Überweisung über denselben Betrag an diese IBAN`;
  return new Map(
    zeilen.map((z) => {
      const infrage = <T extends Andere & { key: string }>(andere: readonly T[]) =>
        andere.filter((x) => x.key !== z.key && vergleichbar(z, x) && !verschieden(z.key, x.key));
      const doppelt = infrage(zeilen as readonly (Andere & { key: string })[]).filter((x) => gleicherZweck(z, x));
      const davor = infrage(erzeugt);
      const frueher = davor.filter((p) => gleicherZweck(z, p));
      const spuren: Spur[] = [
        ...doppelt.map((x) => ({
          text: "Steht zweimal in dieser Liste: gleiche IBAN, gleicher Betrag, gleicher Zweck",
          fragen: true,
          paar: { mit: x.key, bezahlt: false },
        })),
        ...frueher.map((p) => ({ text: fruehere(p), fragen: true, paar: { mit: p.key, bezahlt: true } })),
        // Mit anderem Zweck nur ein Hinweis
        ...(frueher.length === 0 ? davor.slice(0, 1).map((p) => ({ text: fruehere(p), fragen: false })) : []),
      ];
      return [z.key, spuren];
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
 * Abbuchungen an dieselbe IBAN über denselben Betrag, gebucht oder vorgemerkt. Zugeordnete zählen bei Löhnen und Steuern schon als
 * bezahlt; eine freie Überweisung erfährt davon nichts. Gebuchte Abbuchungen zu Belegen findet `zuBelegen`.
 */
async function abbuchungen(zeilen: readonly Gesucht[]): Promise<Map<string, Spur[]>> {
  const ziele = zeilen.flatMap((z) =>
    [...new Set([z.betrag, z.beleg?.offen ?? z.betrag])].map((summe) => ({
      ...{ key: z.key, iban: z.iban, summe, seit: z.seit, frei: ohneSchuld(z), beleg: z.art === "beleg" },
    })),
  );
  const rows = await db.execute<{ key: string; summe: string; tag: string | null; vorgemerkt: boolean }>(sql`
    select z.key, z.summe, x.tag, x.vorgemerkt
      from jsonb_to_recordset(${JSON.stringify(ziele)}::text::jsonb) as z(key text, iban text, summe bigint, seit date, frei boolean, beleg boolean)
      cross join lateral (
        select x.booking_date as tag, false as vorgemerkt from bank_transactions x
         where not z.beleg and x.amount = -z.summe and x.booking_date >= z.seit and replace(coalesce(x.counterparty_iban, ''), ' ', '') = z.iban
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
          text: r.vorgemerkt ? `Die Bank hat eine Abbuchung über ${formatEuro(Number(r.summe))} an diese IBAN vorgemerkt` : abgegangen(r.tag!, Number(r.summe)),
          fragen: true,
        },
      ],
    ]),
  );
}

const abgegangen = (tag: string, betrag: Cents, an = "diese IBAN") => `Am ${datumText(tag)} sind schon ${formatEuro(betrag)} an ${an} abgegangen`;

/** Wer das Geld laut Bank bekam, wenn es nicht die IBAN der Zahlung ist */
const empfaenger = (a: { name: string; iban: string | null }, z: Gesucht) =>
  a.iban === z.iban ? undefined : a.iban === null ? a.name || undefined : `${a.name} mit einer anderen IBAN`;

/** Abbuchungen, die zu diesen Belegen gehören oder gehören können, nach derselben Regel wie im Bankabgleich */
async function zuBelegen(zeilen: readonly Gesucht[], ohne: string | undefined): Promise<Map<string, Spur[]>> {
  const belege = zeilen.filter((z) => z.beleg);
  const gefunden = await abbuchungenZuBelegen(
    belege.map((z) => z.beleg!.documentId),
    db,
    ohne,
  );
  return new Map(
    belege.map((z) => [
      z.key,
      // Die offene Abbuchung der eigenen Überweisung zählt schon als unterwegs
      (gefunden.get(z.beleg!.documentId) ?? [])
        .filter((a) => a.gebuchtAls !== null || !a.eigeneUeberweisung)
        .map((a) =>
          a.gebuchtAls === null
            ? { text: abgegangen(a.tag, a.betrag, empfaenger(a, z)), fragen: true }
            : { text: `Am ${datumText(a.tag)} schon bezahlt und als ${a.gebuchtAls} gebucht`, fragen: true, umhaengen: a.transactionId },
        ),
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

/** Alle Spuren je Zeile; `ohne`: so, als gäbe es diesen Auftrag nicht */
export async function schonBezahlt(alle: readonly Gesucht[], now: Date, ohne?: string): Promise<Map<string, Spur[]>> {
  const zeilen = alle.filter((z) => z.iban !== null);
  if (zeilen.length === 0) return new Map();
  const heute = today(now);
  const quellen = await Promise.all([
    ...[gleicheBelege(alle, now, ohne), gleiche(zeilen, heute, ohne), zuBelegen(zeilen, ohne)],
    ...[abbuchungen(zeilen), dauerauftraege(zeilen, heute)],
  ]);
  return new Map(zeilen.map(({ key }) => [key, quellen.flatMap((q) => q.get(key) ?? [])]));
}
