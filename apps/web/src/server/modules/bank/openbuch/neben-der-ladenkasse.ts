import { type Cents, datumDeutsch } from "@haben/core";
import { and, asc, eq, gt, gte, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { PRIVATES_KONTO } from "../../../db/openbuch/konten-ohne-geld.ts";
import { tageseinnahmen, tageseinnahmeZeilen } from "../../../db/openbuch/kasse.ts";
import { ladenkasseBuchungen, ladenkasseNachtraege } from "../../../db/openbuch/ladenkasse.ts";

/*
 * Geld von Kunden, das während des Betriebs der Ladenkasse ohne sie in die Bücher kam. Erlaubt ist es, versteckt wird es
 * nicht: „Für das Finanzamt“ listet jede Zeile, mit dem Tag, an dem jemand sie eingetragen hat.
 */

export interface NebenDerKasse {
  datum: string;
  eingetragenAm: Date;
  betrag: Cents;
  art: "andere_kasse" | "nachtrag" | "privat";
  text: string;
}

const ART = { andere_kasse: "Abschluss einer anderen Kasse", nachtrag: "Aus der Zeit vor der Ladenkasse", privat: "Auf ein privates Konto" } as const;
export const nebenDerKasseText = ({ datum, eingetragenAm, art, text }: NebenDerKasse): string =>
  `${ART[art]}: ${text}, vom ${datumDeutsch(datum)}, eingetragen am ${eingetragenAm.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" })}`;

/** Alles aus Tagen, an denen eine echte Ladenkasse in Betrieb war, auch wenn es sie inzwischen nicht mehr gibt */
export async function nebenDerLadenkasse(zeitraum: { von: string; bis: string } | null = null, q: Db | Tx = db): Promise<NebenDerKasse[]> {
  const inBetrieb = (spalte: typeof schema.cashEntries.date | typeof schema.bankTransactions.bookingDate) =>
    sql`haben_openbuch_ladenkasse_in_betrieb(${spalte})`;
  const c = schema.cashEntries;
  const imZeitraum = (spalte: typeof c.date | typeof schema.bankTransactions.bookingDate) =>
    zeitraum ? and(gte(spalte, zeitraum.von), lte(spalte, zeitraum.bis)) : undefined;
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
    })
    .from(c)
    .leftJoin(ladenkasseNachtraege, eq(ladenkasseNachtraege.cashEntryId, c.id))
    .leftJoin(tageseinnahmeZeilen, eq(tageseinnahmeZeilen.cashEntryId, c.id))
    .leftJoin(tageseinnahmen, eq(tageseinnahmen.id, tageseinnahmeZeilen.tageseinnahmeId))
    .leftJoin(ladenkasseBuchungen, eq(ladenkasseBuchungen.tageseinnahmeId, tageseinnahmen.id))
    .where(
      and(
        gt(c.amount, 0),
        nichtStorniert,
        imZeitraum(c.date),
        isNull(ladenkasseBuchungen.id),
        or(isNotNull(ladenkasseNachtraege.grund), and(eq(c.kind, "einnahme"), isNotNull(tageseinnahmen.zNummer), inBetrieb(c.date))),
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
        imZeitraum(t.bookingDate),
        inBetrieb(t.bookingDate),
        sql`${m.reversesId} is null and not exists (select 1 from bank_manual_entries r where r.reverses_id = ${m.id})`,
      ),
    )
    .orderBy(asc(t.bookingDate));
  return [
    ...bar.map(({ grund, kasse: name, zNummer, text, ...zeile }) =>
      grund === null
        ? { ...zeile, art: "andere_kasse" as const, text: `${name}, Z ${zNummer}` }
        : { ...zeile, art: "nachtrag" as const, text: `${text} (${grund})` },
    ),
    ...privat.map((zeile) => ({ ...zeile, art: "privat" as const })),
  ].toSorted((a, b) => a.datum.localeCompare(b.datum));
}
