import { compactIban, inBasisPoints, inCents, isValidIban, skontoZeile } from "@haben/core";
import { and, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { belegZahlungsangaben } from "../../db/openbuch/belegzahlung.ts";
import { zugangName } from "../../zugang-name.ts";
import { BankError } from "./bank-error.ts";

/*
 * Angaben zur Zahlung eines Belegs: ob der Lieferant abbucht, an welche IBAN es geht und welches Skonto gilt. Gebucht wird
 * daraus nichts, deshalb gehen sie auch am gebuchten Beleg. IBAN und Skonto gehen über documentPayees denselben Weg wie die
 * Angaben einer E-Rechnung, samt der Prüfung gegen den Kontakt (#410).
 */

const a = belegZahlungsangaben;

export const zahlungsangabenSchema = z.object({
  documentId: z.uuid(),
  abbuchung: z.boolean(),
  abbuchungAm: z.iso.date().nullable().default(null),
  mandat: z.string().trim().max(35, "Höchstens 35 Zeichen.").default(""),
  iban: z
    .string()
    .max(60)
    .default("")
    .transform((v) => compactIban(v))
    .refine((v) => v === "" || isValidIban(v), "Die Prüfziffer dieser IBAN stimmt nicht. Vergleiche sie mit dem Beleg."),
  /** Satz in Basispunkten, Frist in Tagen ab dem Belegdatum; ohne `base` gilt er auf den ganzen Betrag */
  skonto: z
    .object({
      percent: inBasisPoints(z.number().int().min(1, "Skonto mindestens 0,01 %").max(9_999, "Skonto unter 100 %")),
      days: z.number().int().min(1, "Skontofrist mindestens 1 Tag").max(120, "Skontofrist höchstens 120 Tage"),
      base: inCents(z.number().int().min(1)).nullable().default(null),
    })
    .nullable()
    .default(null),
});

export type ZahlungsangabenInput = z.input<typeof zahlungsangabenSchema>;

export interface Zahlungsangaben {
  abbuchung: boolean;
  abbuchungAm: string | null;
  mandat: string;
  iban: string;
  skonto: { percent: number; days: number; base: number | null } | null;
  /** Wann und von wem zuletzt gesetzt, für die Bestätigung der IBAN */
  stand: Date;
  von: string;
}

/** Angaben je Beleg; ohne Eintrag fehlt der Beleg */
export async function zahlungsangabenZu(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, Zahlungsangaben>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({ r: a, name: zugangName(a.updatedBy) })
    .from(a)
    .leftJoin(schema.user, eq(schema.user.id, a.updatedBy))
    .where(inArray(a.documentId, [...ids]));
  return new Map(
    rows.map(({ r, name }) => [
      r.documentId,
      {
        abbuchung: r.abbuchung,
        abbuchungAm: r.abbuchungAm,
        mandat: r.mandat,
        iban: r.iban,
        skonto: r.skontoProzent !== null && r.skontoTage !== null ? { percent: r.skontoProzent, days: r.skontoTage, base: r.skontoBasis } : null,
        stand: r.updatedAt,
        von: name ?? r.updatedBy,
      },
    ]),
  );
}

/** Belege, die der Lieferant abbucht: Überweist sie jemand, sind sie doppelt bezahlt */
export async function abgebuchte(ids: readonly string[], q: Db | Tx = db): Promise<Set<string>> {
  return new Set([...(await zahlungsangabenZu(ids, q))].flatMap(([id, angaben]) => (angaben.abbuchung ? [id] : [])));
}

/** Speichert die Angaben; eine unveränderte Eingabe schreibt nichts */
export async function setzeZahlungsangaben(actor: string, input: ZahlungsangabenInput): Promise<void> {
  await withActor(actor, (tx) => setzeZahlungsangabenIn(tx, actor, input));
}

/** Wie `setzeZahlungsangaben`, in einer laufenden Transaktion */
export async function setzeZahlungsangabenIn(tx: Tx, actor: string, input: ZahlungsangabenInput): Promise<void> {
  const { documentId, skonto, ...rest } = zahlungsangabenSchema.parse(input);
  const werte = {
    abbuchung: rest.abbuchung,
    abbuchungAm: rest.abbuchung ? rest.abbuchungAm : null,
    mandat: rest.abbuchung ? rest.mandat : "",
    iban: rest.iban,
    skontoProzent: skonto?.percent ?? null,
    skontoTage: skonto?.days ?? null,
    skontoBasis: skonto?.base ?? null,
  };
  const d = schema.documents;
  const [doc] = await tx.select({ gross: d.gross }).from(d).where(eq(d.id, documentId)).for("share");
  if (!doc) throw new BankError("Beleg nicht gefunden.");
  const c = schema.documentCancellations;
  const [storno] = await tx.select({ id: c.id }).from(c).where(eq(c.documentId, documentId));
  if (storno) throw new BankError("Der Beleg ist storniert.");
  if (skonto?.base && doc.gross > 0 && skonto.base > doc.gross) throw new BankError("Der Betrag mit Skonto ist höher als der Beleg.");
  const [bisher] = await tx.select().from(a).where(eq(a.documentId, documentId)).for("update");
  const gleich = (Object.keys(werte) as (keyof typeof werte)[]).every((k) => (bisher ? bisher[k] === werte[k] : werte[k] === null || !werte[k]));
  if (gleich) return;
  const neu = { ...werte, updatedBy: actor, updatedAt: new Date() };
  await tx
    .insert(a)
    .values({ documentId, ...neu })
    .onConflictDoUpdate({ target: a.documentId, set: neu });
}

/** „Wird abgebucht“ aus dem Feld „Bezahlung“; Skonto und IBAN bleiben */
export async function setzeAbbuchung(actor: string, documentId: string, abbuchung: boolean): Promise<void> {
  const bisher = (await zahlungsangabenZu([documentId])).get(documentId);
  if ((bisher?.abbuchung ?? false) === abbuchung) return;
  await setzeZahlungsangaben(actor, { documentId, abbuchung, iban: bisher?.iban, skonto: bisher?.skonto });
}

/**
 * Bucht der Lieferant ab? So war es am zuletzt gebuchten Beleg desselben Lieferanten, der über die Bank lief. Der neue Beleg
 * bekommt dieselbe Angabe samt Mandat; der Tag steht auf dem neuen.
 */
export async function uebernimmAbbuchung(tx: Tx, actor: string, documentId: string): Promise<void> {
  const d = schema.documents;
  const [doc] = await tx.select({ name: d.supplierName, ustId: d.supplierUstId, payment: d.payment, dueDate: d.dueDate }).from(d).where(eq(d.id, documentId));
  if (doc?.payment !== "bank" || !doc.name.trim()) return;
  const [letzter] = await tx
    .select({ abbuchung: a.abbuchung, mandat: a.mandat })
    .from(d)
    .leftJoin(a, eq(a.documentId, d.id))
    .where(
      and(
        ne(d.id, documentId),
        isNotNull(d.lockedAt),
        eq(d.payment, "bank"),
        doc.ustId ? eq(d.supplierUstId, doc.ustId) : sql`lower(${d.supplierName}) = lower(${doc.name})`,
      ),
    )
    .orderBy(desc(d.lockedAt))
    .limit(1);
  if (!letzter?.abbuchung) return;
  await tx
    .insert(a)
    .values({ documentId, abbuchung: true, mandat: letzter.mandat ?? "", abbuchungAm: doc.dueDate, updatedBy: actor })
    .onConflictDoNothing();
}

/** Das Skonto der Angaben in der Form der E-Rechnung, wie documentPayees es weitergibt; null ohne */
export const skontoText = (angaben: Zahlungsangaben | undefined): string | null =>
  angaben?.skonto
    ? skontoZeile({ days: angaben.skonto.days, percent: angaben.skonto.percent, ...(angaben.skonto.base !== null && { base: angaben.skonto.base }) })
    : null;
