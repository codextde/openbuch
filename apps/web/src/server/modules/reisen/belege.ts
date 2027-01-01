import { type Cents, documentOpen } from "@haben/core";
import { and, desc, eq, gte, inArray, lte, notExists, or, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { reiseAuslagen, reiseBelege, reisen } from "../../db/openbuch/reisen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { paidByTarget } from "../rechnungen/index.ts";
import { belegzeitraum } from "./fahrten.ts";
import { gilt, reiseSichtbar } from "./person.ts";

/* Belege zur Reise: Hotelrechnung, Fahrkarte, Taxi. Aufwand und Vorsteuer bucht der Beleg selbst, die Reise nennt ihn nur */

export interface Reisebelegzeile {
  documentId: string;
  /** Tag der Rechnung, sonst der Tag des Hochladens */
  datum: string;
  text: string;
  betrag: Cents;
  /** Was am Beleg noch zu zahlen ist, bei einem auf Rechnung: So viel bekommt zurück, wer ihn ausgelegt hat. null: schon bar oder privat bezahlt */
  offen: Cents | null;
  /** Rechnung über eine Übernachtung */
  unterkunft: boolean;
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
  // Ausgeschrieben: Bei nur einer Tabelle im FROM lässt Drizzle ihren Namen weg, und „id“ meinte die Position
  unterkunft: sql<boolean>`exists (select 1 from document_splits s where s.document_id = documents.id and s.category = 'uebernachtung')`,
};

type Zeile = Omit<Reisebelegzeile, "offen">;

/** Ein Entwurf ist noch über den ganzen Betrag offen, ein bezahlter Beleg gar nicht mehr */
async function mitOffen<T extends Zeile>(zeilen: readonly T[], q: Db | Tx = db): Promise<(T & Pick<Reisebelegzeile, "offen">)[]> {
  const bezahlt = await paidByTarget(
    "document_id",
    zeilen.filter((z) => z.zahlung === "bank" && z.gebucht).map((z) => z.documentId),
    q,
  );
  return zeilen.map((z) => ({ ...z, offen: z.zahlung === "bank" ? Math.max(0, -documentOpen(z.betrag, bezahlt.get(z.documentId) ?? 0)) : null }));
}

const nichtStorniert = () =>
  notExists(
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
    .where(and(eq(reiseBelege.documentId, sql`${d.id}`), gilt(), reiseId ? sql`${reisen.id} <> ${reiseId}` : undefined));
  return mitOffen(
    await db
      .select(spalten)
      .from(d)
      .where(and(gte(spalten.datum, von), lte(spalten.datum, bis), sql`${d.gross} > 0`, nichtStorniert(), notExists(vergeben)))
      .orderBy(desc(spalten.datum), d.id)
      .limit(300),
  );
}

export type ReisebelegMitWahl = Reisebelegzeile & { ausgelegt: boolean; bezahltAm: string | null };

/** Belege, die an der Reise hängen; für eine Auslage zählt, was die Reise bezahlt hat, im Entwurf, was noch offen ist */
export async function belegeDer(reiseIds: readonly string[], q: Db | Tx = db): Promise<Map<string, ReisebelegMitWahl[]>> {
  if (reiseIds.length === 0) return new Map();
  const z = belegzahlungen;
  const bezahlt = sql<number | null>`(select -sum(${z.amount}) from ${reiseAuslagen} join ${z} on ${z.id} = ${reiseAuslagen.belegzahlungId}
    where ${reiseAuslagen.reiseId} = ${reiseBelege.reiseId} and ${z.documentId} = ${reiseBelege.documentId})`.mapWith((v) => (v === null ? null : Number(v)));
  const rows = await q
    .select({ reiseId: reiseBelege.reiseId, ausgelegt: reiseBelege.ausgelegt, bezahltAm: reiseBelege.bezahltAm, bezahlt, ...spalten })
    .from(reiseBelege)
    .innerJoin(d, eq(d.id, reiseBelege.documentId))
    .where(inArray(reiseBelege.reiseId, [...reiseIds]))
    .orderBy(spalten.datum, d.id);
  return (await mitOffen(rows, q)).reduce(
    (map, { reiseId, bezahlt: summe, ...b }) =>
      map.set(reiseId, [...(map.get(reiseId) ?? []), { ...b, betrag: b.ausgelegt ? (summe ?? b.offen ?? b.betrag) : b.betrag }]),
    new Map<string, ReisebelegMitWahl[]>(),
  );
}

/** Reisen, zu denen ein Beleg gehört, für den Hinweis am Beleg */
export async function reisenZumBeleg(documentId: string): Promise<{ id: string; nummer: string | null; ziel: string }[]> {
  const zeilen = await db
    .select({ id: reisen.id, nummer: reisen.nummer, ziel: reisen.ziel, reisender: reisen.reisender })
    .from(reiseBelege)
    .innerJoin(reisen, eq(reisen.id, reiseBelege.reiseId))
    .where(and(eq(reiseBelege.documentId, documentId), or(gilt(), sql`${reisen.gebuchtAt} is null`)));
  return zeilen.filter((r) => reiseSichtbar(r.reisender)).map(({ id, nummer, ziel }) => ({ id, nummer, ziel }));
}
