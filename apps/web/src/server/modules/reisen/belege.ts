import type { Cents } from "@haben/core";
import { and, desc, eq, gte, inArray, lte, notExists, or, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { reiseAuslagen, reiseBelege, reisen } from "../../db/openbuch/reisen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { belegzeitraum } from "./fahrten.ts";
import { gilt, reiseSichtbar } from "./person.ts";

/* Belege zur Reise: Hotelrechnung, Fahrkarte, Taxi. Aufwand und Vorsteuer bucht der Beleg selbst, die Reise nennt ihn nur */

export interface Reisebelegzeile {
  documentId: string;
  /** Tag der Rechnung, sonst der Tag des Hochladens */
  datum: string;
  text: string;
  betrag: Cents;
  gebucht: boolean;
  /** Zahlungsweg am Beleg: auf Rechnung (bank), privat oder bar */
  zahlung: "bank" | "privat" | "kasse";
}

const d = schema.documents;

const spalten = {
  documentId: d.id,
  datum: sql<string>`coalesce(${d.documentDate}, (${d.uploadedAt} at time zone 'Europe/Berlin')::date)::text`,
  text: sql<string>`coalesce(nullif(concat_ws(' · ', nullif(${d.supplierName}, ''), nullif(${d.invoiceNumber}, '')), ''), ${d.filename})`,
  betrag: d.gross,
  gebucht: sql<boolean>`${d.status} = 'gebucht'`,
  zahlung: d.payment,
};

const nichtStorniert = notExists(
  db
    .select({ id: schema.documentCancellations.id })
    .from(schema.documentCancellations)
    .where(eq(schema.documentCancellations.documentId, sql`${d.id}`)),
);

/** Belege um den Zeitraum der Reise, neueste zuerst, ohne die einer anderen gebuchten Reise; leer ohne das Recht „Belege“ */
export async function belegeZurWahl({ beginn, ende, reiseId }: { beginn: string; ende: string; reiseId?: string }): Promise<Reisebelegzeile[]> {
  if (!sichtDerAnfrage()("belege")) return [];
  const { von, bis } = belegzeitraum(beginn, ende);
  const vergeben = db
    .select({ id: reiseBelege.documentId })
    .from(reiseBelege)
    .innerJoin(reisen, eq(reisen.id, reiseBelege.reiseId))
    .where(and(eq(reiseBelege.documentId, sql`${d.id}`), gilt, reiseId ? sql`${reisen.id} <> ${reiseId}` : undefined));
  return db
    .select(spalten)
    .from(d)
    .where(and(gte(spalten.datum, von), lte(spalten.datum, bis), sql`${d.gross} > 0`, nichtStorniert, notExists(vergeben)))
    .orderBy(desc(spalten.datum), d.id)
    .limit(300);
}

export type ReisebelegMitWahl = Reisebelegzeile & { ausgelegt: boolean };

/** Belege, die an der Reise hängen; bei einer gebuchten Reise zählt für eine Auslage, was sie bezahlt hat */
export async function belegeDer(reiseIds: readonly string[], q: Db | Tx = db): Promise<Map<string, ReisebelegMitWahl[]>> {
  if (reiseIds.length === 0) return new Map();
  const z = belegzahlungen;
  const bezahlt = sql<number | null>`(select -sum(${z.amount}) from ${reiseAuslagen} join ${z} on ${z.id} = ${reiseAuslagen.belegzahlungId}
    where ${reiseAuslagen.reiseId} = ${reiseBelege.reiseId} and ${z.documentId} = ${reiseBelege.documentId})`.mapWith((v) => (v === null ? null : Number(v)));
  const rows = await q
    .select({ reiseId: reiseBelege.reiseId, ausgelegt: reiseBelege.ausgelegt, bezahlt, ...spalten })
    .from(reiseBelege)
    .innerJoin(d, eq(d.id, reiseBelege.documentId))
    .where(inArray(reiseBelege.reiseId, [...reiseIds]))
    .orderBy(spalten.datum, d.id);
  return rows.reduce(
    (map, { reiseId, bezahlt: summe, ...b }) => map.set(reiseId, [...(map.get(reiseId) ?? []), { ...b, betrag: b.ausgelegt ? (summe ?? b.betrag) : b.betrag }]),
    new Map<string, ReisebelegMitWahl[]>(),
  );
}

/** Reisen, zu denen ein Beleg gehört, für den Hinweis am Beleg */
export async function reisenZumBeleg(documentId: string): Promise<{ id: string; nummer: string | null; ziel: string }[]> {
  const zeilen = await db
    .select({ id: reisen.id, nummer: reisen.nummer, ziel: reisen.ziel, reisender: reisen.reisender })
    .from(reiseBelege)
    .innerJoin(reisen, eq(reisen.id, reiseBelege.reiseId))
    .where(and(eq(reiseBelege.documentId, documentId), or(gilt, sql`${reisen.gebuchtAt} is null`)));
  return zeilen.filter((r) => reiseSichtbar(r.reisender)).map(({ id, nummer, ziel }) => ({ id, nummer, ziel }));
}
