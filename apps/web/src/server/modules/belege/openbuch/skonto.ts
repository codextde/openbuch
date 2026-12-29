import { addDays } from "@haben/core";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { belegKategorieSql } from "../../../db/beleg-kategorie.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { belegAngaben } from "../../../db/openbuch/belege.ts";
import { hatEntnahmezeile, skontoAngaben, type SkontoAngabe, skontoMoeglich, skontoStufen } from "../../bank/index.ts";
import { DocumentError } from "../document-error.ts";
import type { Document } from "../documents.ts";
import { vorsteuerVorherUebernehmen } from "./vorsteuer.ts";
import { weitereDateienUebernehmen } from "./weitere-dateien.ts";

/*
 * Skonto von Hand am Beleg, für Rechnungen auf Papier und als PDF. Es ändert keine Buchung: Überweisungsliste, GiroCode und
 * Liquiditätsvorschau bieten es an, gebucht wird es erst mit der gekürzten Zahlung (§ 17 Abs. 1 Satz 2 UStG).
 */

/** Warum sich an diesem Beleg kein erhaltenes Skonto buchen ließe, sonst null */
async function skontoHindernis(doc: Document): Promise<string | null> {
  if (doc.gross < 0) return "Eine Gutschrift hat kein Skonto.";
  const { documents: d } = schema;
  const [zeile] = await db
    .select({ category: belegKategorieSql(d.id, d.category) })
    .from(d)
    .where(eq(d.id, doc.id));
  return skontoMoeglich({
    reverseCharge: doc.reverseCharge,
    privateShare: doc.privateShare,
    entnahmezeile: await hatEntnahmezeile(doc.id),
    category: zeile?.category ?? null,
  }).grund;
}

export interface SkontoAmBeleg {
  /** Von Hand eingetragen; geht der E-Rechnung vor */
  angabe: SkontoAngabe | null;
  /** Stufen aus der E-Rechnung, höchster Satz zuerst */
  eRechnung: SkontoAngabe[];
  hindernis: string | null;
}

export async function skontoAmBeleg(doc: Document): Promise<SkontoAmBeleg> {
  const angabe = (await skontoAngaben([doc.id])).get(doc.id) ?? null;
  const bedingungen = doc.extractedBy === "zugferd" || doc.extractedBy === "xrechnung" ? doc.extraction?.paymentTerms : null;
  const datum = doc.documentDate;
  const stufen = datum && typeof bedingungen === "string" ? skontoStufen(datum, undefined, bedingungen) : [];
  return {
    angabe,
    eRechnung: stufen.map((s) => ({ satz: s.percent, bis: addDays(datum!, s.days) })).sort((a, b) => b.satz - a.satz),
    hindernis: await skontoHindernis(doc),
  };
}

/** Trägt das Skonto ein; null nimmt es wieder weg */
export async function skontoSpeichern(actor: string, id: string, angabe: SkontoAngabe | null): Promise<void> {
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  if (angabe) {
    const hindernis = await skontoHindernis(doc);
    if (hindernis) throw new DocumentError(hindernis);
    if (doc.documentDate && angabe.bis < doc.documentDate) {
      throw new DocumentError(`Die Skontofrist endet vor dem Belegdatum ${formatDate(doc.documentDate)}.`);
    }
  }
  await withActor(actor, (tx) => schreiben(tx, id, angabe));
}

async function schreiben(tx: Tx, documentId: string, angabe: SkontoAngabe | null) {
  const set = { skontoSatz: angabe?.satz ?? null, skontoBis: angabe?.bis ?? null, geaendertAt: new Date() };
  if (angabe)
    await tx
      .insert(belegAngaben)
      .values({ documentId, ...set })
      .onConflictDoUpdate({ target: belegAngaben.documentId, set });
  else await tx.update(belegAngaben).set(set).where(eq(belegAngaben.documentId, documentId));
}

/** Was OpenBuch bei „Neu erfassen“ vom stornierten Beleg mitnimmt: Dateien, Skonto und Vorsteueranteile, denn es ist dieselbe Rechnung */
export async function neuerfassungErgaenzen(tx: Tx, altId: string, neu: { id: string; sha256: string }): Promise<void> {
  await weitereDateienUebernehmen(tx, altId, neu);
  const skonto = (await skontoAngaben([altId], tx)).get(altId);
  if (skonto) await schreiben(tx, neu.id, skonto);
  await vorsteuerVorherUebernehmen(tx, altId, neu.id);
}
