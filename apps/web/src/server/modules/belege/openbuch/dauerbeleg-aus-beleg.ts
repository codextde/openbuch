import { addMonthsAnchored, folgeTermin, type Recurrence, terminAbStichtag } from "@haben/core";
import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { type DauerbelegValues, ohneFremdeKonten } from "../../../../lib/dauerbeleg-werte.ts";
import { formatSize } from "../../../../lib/format.ts";
import { LEERE_LAUFZEIT } from "../../../../lib/vertragslaufzeit.ts";
import { documentNotCancelled } from "../../../db/document-cancelled.ts";
import { db, schema } from "../../../db/index.ts";
import { firmenPfad } from "../../../firmen/kontext.ts";
import { ownAccountsOverview } from "../../eigene-konten/index.ts";
import type { Document } from "../documents.ts";
import { belegMitPositionen, positionenDerReihe } from "../vorlage-aus-umsatz.ts";
import { intervallAus } from "./intervall.ts";

/*
 * „Dauerbeleg daraus anlegen“ an jedem Beleg, auch am gebuchten (BE-143). Der Beleg selbst bleibt, wie er ist; das Formular
 * bekommt Lieferant, Beträge und Kategorien, das Intervall aus früheren Belegen desselben Lieferanten.
 */

/** So weit darf der Betrag eines früheren Belegs abweichen, in Prozent */
const BETRAG_SPIELRAUM = 10;
const JAHRE_ZURUECK = 3;

export interface DauerbelegAusBeleg {
  belegId: string;
  datei: { href: string; name: string; groesse: string };
  /** Zahl der Belege, aus denen das Intervall stammt; null: geraten ist nichts, es steht auf monatlich */
  ausBelegen: number | null;
  initial: DauerbelegValues;
}

/** Datum des jüngsten Belegs dieser Reihe und ihr Abstand */
async function reiheZu(doc: Document & { documentDate: string }): Promise<{ letzter: string; intervall: Recurrence | null; anzahl: number }> {
  const d = schema.documents;
  const spielraum = Math.round((Math.abs(doc.gross) * BETRAG_SPIELRAUM) / 100);
  const ab = addMonthsAnchored(doc.documentDate, -12 * JAHRE_ZURUECK, Number(doc.documentDate.slice(8, 10)));
  const reihe = await db
    .select({ datum: sql<string>`${d.documentDate}::text` })
    .from(d)
    .where(
      and(
        doc.supplierContactId ? eq(d.supplierContactId, doc.supplierContactId) : sql`lower(${d.supplierName}) = lower(${doc.supplierName})`,
        eq(d.currency, doc.currency),
        sql`abs(${d.gross} - ${doc.gross}) <= ${spielraum}`,
        isNotNull(d.documentDate),
        gte(d.documentDate, ab),
        isNull(d.abgelegtAm),
        documentNotCancelled(),
      ),
    );
  const daten = [...new Set(reihe.map((r) => r.datum))].sort();
  return { letzter: daten.at(-1) ?? doc.documentDate, intervall: intervallAus(daten), anzahl: daten.length };
}

/** Vorbelegung des Dauerbeleg-Formulars; null, wenn aus diesem Beleg keiner werden kann */
export async function dauerbelegAusBeleg(id: string, heute: string): Promise<DauerbelegAusBeleg | null> {
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, id));
  const { documentDate, ...rest } = doc ?? { documentDate: null };
  if (!doc || !documentDate || doc.recurringDocumentId || doc.abgelegtAm || doc.gross <= 0) return null;
  const beleg = (await belegMitPositionen(id))!;
  const { letzter, intervall, anzahl } = await reiheZu({ ...rest, documentDate } as Document & { documentDate: string });
  const recurrence = intervall ?? "P1M";
  const anchorDay = Number(letzter.slice(8, 10));
  const nextDate = terminAbStichtag({ nextDate: folgeTermin(letzter, { recurrence, anchorDay }), recurrence, anchorDay }, heute);
  const konten = (await ownAccountsOverview()).accounts.filter((k) => !k.archived);
  const amounts = ohneFremdeKonten(positionenDerReihe(doc.gross, beleg.zeilen, doc.currency === "EUR"), konten);
  const ziel = doc.dueDate ? Math.round((Date.parse(doc.dueDate) - Date.parse(documentDate)) / 86_400_000) : 0;
  return {
    belegId: id,
    datei: { href: `${firmenPfad()}/api/beleg/${id}?download`, name: doc.filename, groesse: formatSize(doc.size) },
    ausBelegen: intervall ? anzahl : null,
    initial: {
      name: doc.supplierName,
      supplierName: doc.supplierName,
      supplierUstId: doc.supplierUstId,
      supplierContactId: doc.supplierContactId,
      reference: "",
      payment: doc.payment,
      amounts,
      taxShown: amounts.some((a) => a.tax !== 0),
      kleinbetrag: false,
      note: "",
      recurrence,
      nextDate,
      anchorDay,
      startDate: null,
      endDate: null,
      dueDays: Math.min(120, Math.max(0, ziel)),
      laufzeit: LEERE_LAUFZEIT,
    },
  };
}
