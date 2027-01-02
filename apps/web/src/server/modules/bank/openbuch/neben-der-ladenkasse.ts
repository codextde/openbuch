import { type Cents, datumDeutsch, POSTEN_ARTEN } from "@haben/core";
import { and, asc, between, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { PRIVATES_KONTO } from "../../../db/openbuch/konten-ohne-geld.ts";
import { tageseinnahmen, tageseinnahmeZeilen } from "../../../db/openbuch/kasse.ts";
import { ladenkasseBuchungen, ladenkasseNachtraege } from "../../../db/openbuch/ladenkasse.ts";
import { posten, postenBewegungen } from "../../../db/openbuch/posten.ts";

/*
 * Geld von Kunden, das während des Betriebs der Ladenkasse ohne sie in die Bücher kam. Erlaubt ist es, versteckt wird es
 * nicht: „Für das Finanzamt“ listet jede Zeile, mit dem Tag, an dem jemand sie eingetragen hat.
 */

export interface NebenDerKasse {
  datum: string;
  eingetragenAm: Date;
  betrag: Cents;
  art: "andere_kasse" | "nachtrag" | "privat" | "posten";
  text: string;
}

const ART = {
  andere_kasse: "Abschluss einer anderen Kasse",
  nachtrag: "Aus der Zeit vor der Ladenkasse",
  privat: "Auf ein privates Konto",
  posten: "Bar, kein Umsatz",
} as const;
export const nebenDerKasseText = ({ datum, eingetragenAm, art, text }: NebenDerKasse): string =>
  `${ART[art]}: ${text}, vom ${datumDeutsch(datum)}, eingetragen am ${eingetragenAm.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" })}`;

type Tag = typeof schema.cashEntries.date | typeof schema.bankTransactions.bookingDate;
type Eingetragen = typeof schema.cashEntries.createdAt | typeof schema.bankTransactions.createdAt;
const tagAus = (eingetragen: Eingetragen) => sql<string>`(${eingetragen} at time zone 'Europe/Berlin')::date`;

/**
 * Alles aus Tagen, an denen eine echte Ladenkasse in Betrieb war, und alles, was jemand an solchen Tagen mit einem früheren
 * Datum eingetragen hat. Auch in einem Zeitraum zählt beides, sonst fehlte ein Nachtrag in jedem Export
 */
export async function nebenDerLadenkasse(zeitraum: { von: string; bis: string } | null = null, q: Db | Tx = db): Promise<NebenDerKasse[]> {
  const amTag = (tag: Tag) => sql`haben_openbuch_ladenkasse_in_betrieb(${tag})`;
  const eingetragenImBetrieb = (eingetragen: Eingetragen) => sql`exists (select 1 from openbuch_ladenkassen k join openbuch_ladenkasse_tse s on s.id = k.tse_id
    where s.umgebung = 'echt' and k.created_at <= ${eingetragen} and (k.ausser_betrieb_am is null or ${tagAus(eingetragen)} <= k.ausser_betrieb_am))`;
  const imZeitraum = (tag: Tag, eingetragen: Eingetragen) =>
    zeitraum ? or(between(tag, zeitraum.von, zeitraum.bis), between(tagAus(eingetragen), zeitraum.von, zeitraum.bis)) : undefined;
  const c = schema.cashEntries;
  const nichtStorniert = sql`${c.reversesId} is null and not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`;
  const bar = await q
    .select({
      datum: c.date,
      eingetragenAm: c.createdAt,
      betrag: c.amount,
      text: c.text,
      grund: ladenkasseNachtraege.grund,
      kasse: tageseinnahmen.kasse,
      zNummer: tageseinnahmen.zNummer,
      posten: posten.art,
    })
    .from(c)
    .leftJoin(ladenkasseNachtraege, eq(ladenkasseNachtraege.cashEntryId, c.id))
    .leftJoin(tageseinnahmeZeilen, eq(tageseinnahmeZeilen.cashEntryId, c.id))
    .leftJoin(tageseinnahmen, eq(tageseinnahmen.id, tageseinnahmeZeilen.tageseinnahmeId))
    .leftJoin(ladenkasseBuchungen, eq(ladenkasseBuchungen.tageseinnahmeId, tageseinnahmen.id))
    .leftJoin(postenBewegungen, eq(postenBewegungen.cashEntryId, c.id))
    .leftJoin(posten, eq(posten.id, postenBewegungen.postenId))
    .where(
      and(
        nichtStorniert,
        imZeitraum(c.date, c.createdAt),
        isNull(ladenkasseBuchungen.id),
        or(
          isNotNull(ladenkasseNachtraege.grund),
          // Ein früherer Tag einer anderen Kasse hat seinen Grund als Nachtrag
          and(gt(c.amount, 0), eq(c.kind, "einnahme"), isNotNull(tageseinnahmen.zNummer), amTag(c.date)),
          and(gt(c.amount, 0), eq(c.kind, "posten"), or(amTag(c.date), eingetragenImBetrieb(c.createdAt))),
        ),
      ),
    )
    .orderBy(asc(c.number));
  const [t, m] = [schema.bankTransactions, schema.bankManualEntries];
  const privat = await q
    .select({ datum: t.bookingDate, eingetragenAm: t.createdAt, betrag: t.amount, text: t.purpose })
    .from(t)
    .innerJoin(m, eq(m.transactionId, t.id))
    .where(
      and(
        eq(t.bankAccountId, PRIVATES_KONTO),
        gt(t.amount, 0),
        imZeitraum(t.bookingDate, t.createdAt),
        or(amTag(t.bookingDate), eingetragenImBetrieb(t.createdAt)),
        sql`${m.reversesId} is null and not exists (select 1 from bank_manual_entries r where r.reverses_id = ${m.id})`,
      ),
    )
    .orderBy(asc(t.bookingDate));
  return [
    ...bar.map(({ grund, kasse: name, zNummer, posten: art, text, ...zeile }): NebenDerKasse => {
      if (grund !== null) return { ...zeile, art: "nachtrag", text: `${text} (${grund})` };
      if (art !== null) return { ...zeile, art: "posten", text: `${POSTEN_ARTEN[art].label}, ${text}` };
      return { ...zeile, art: "andere_kasse", text: `${name}, Z ${zNummer}` };
    }),
    ...privat.map((zeile) => ({ ...zeile, art: "privat" as const })),
  ].toSorted((a, b) => a.datum.localeCompare(b.datum));
}
