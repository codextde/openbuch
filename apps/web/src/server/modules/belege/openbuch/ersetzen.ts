import { documentOpen, formatEuro } from "@haben/core";
import { readEInvoiceXml } from "@haben/dokumente";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { sperreEigeneKonten } from "../../../db/eigene-konten-sperre.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { belegAnforderungen } from "../../../db/openbuch/belege.ts";
import { sniff } from "../../../storage.ts";
import { today } from "../../../today.ts";
import { allocateIn, documentBankAllocations } from "../../bank/index.ts";
import { ablegenDocument } from "../ablegen.ts";
import { bookDocumentIn } from "../beleg-buchen.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { cancelDocumentIn } from "../cancellation.ts";
import { stornoHindernisse } from "./storno.ts";
import { geerbteAnteile, setzeAnteile } from "./vorsteuer.ts";
import { copyBelegangaben } from "../zuwendungen.ts";
import { DocumentError } from "../document-error.ts";
import { type Document, uploadDocument } from "../documents.ts";
import { duplicateDocument } from "../duplizieren.ts";
import { einzigePosition, istEntnahme, loadPositionen, ohnePlatz, schreibePositionen, sperreKostenstellen, type Belegposition } from "../positionen.ts";

/*
 * Eine korrigierte Rechnung tritt an die Stelle der ersten: Der alte Beleg wird storniert (gebucht) oder abgelegt (noch nicht
 * gebucht), der neue bekommt dessen Kontierung, und die Zahlung wandert mit. Storno, Buchung und Zuordnung laufen in einer
 * Transaktion: Scheitert eines, bleibt der alte Beleg, wie er war.
 */

async function lade(tx: Tx | typeof db, id: string): Promise<Document> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  return doc;
}

/**
 * Legt die korrigierte Datei als Beleg an; liegt sie schon als offener da, etwa aus dem Postfach, gilt dieser. Eine E-Rechnung
 * bringt ihre Angaben mit, jede andere Datei bekommt die des alten Belegs zum Anpassen.
 */
export async function korrekturdatei(actor: string, altId: string, file: { bytes: Uint8Array; filename: string }): Promise<string> {
  const mimeType = sniff(file.bytes)?.mimeType ?? "";
  const eRechnung = await readEInvoiceXml({ ...file, mimeType }).catch(() => null);
  const { id, duplicate } = eRechnung ? await uploadDocument(actor, file) : await duplicateDocument(actor, altId, file);
  if (id === altId) throw new DocumentError("Das ist dieselbe Datei wie bisher. Wähle die korrigierte Rechnung.");
  if (duplicate && (await lade(db, id)).lockedAt) throw new DocumentError("Diese Datei ist schon als eigener Beleg gebucht.");
  return id;
}

/** Kontierung des alten Belegs auf die Positionen des neuen: eine einzige gilt für alle, sonst die erste mit demselben Satz */
function kontiert(neu: readonly Belegposition[], alt: readonly Belegposition[]) {
  const einzige = einzigePosition(alt) ?? null;
  return ohnePlatz(neu).map((p) => {
    const quelle = einzige ?? alt.find((a) => a.taxRate === p.taxRate && a.category !== "privatentnahme");
    if (!quelle) return p;
    const { category, ownAccountId, kost1Id, kost2Id, assetNumber } = quelle;
    return { ...p, category, ownAccountId, kost1Id, kost2Id, assetNumber };
  });
}

/**
 * Warum OpenBuch die korrigierte Rechnung nicht gleich bucht; null, wenn es geht. Welcher Teil der neuen Beträge privat ist oder
 * zu welchem Anteil die Vorsteuer abziehbar ist, steht nicht in der Rechnung: Gleich gebucht zöge der Beleg zu viel ab.
 */
async function nurEntwurf(tx: Tx, alt: Document): Promise<string | null> {
  const positionen = await loadPositionen(alt.id, tx);
  if (alt.privateShare > 0 || positionen.some(istEntnahme))
    return "Der alte Beleg war zum Teil privat. Trag den privaten Teil am neuen ein und buche ihn dann.";
  if ((await geerbteAnteile(tx, alt, positionen)).abweichend)
    return "Der alte Beleg zieht die Vorsteuer nur zum Teil oder je Position verschieden ab. Prüfe die Anteile am neuen und buche ihn dann.";
  return null;
}

/** Lieferant, Bezahlung und Notiz bleiben, Nummer, Datum und Beträge kommen aus der neuen Rechnung */
async function uebernehmeKontierung(tx: Tx, alt: Document, neu: Document) {
  const bisher = await loadPositionen(alt.id, tx);
  const positionen = kontiert(await loadPositionen(neu.id, tx), bisher);
  const { beleg, saetze } = await geerbteAnteile(tx, alt, bisher);
  await sperreEigeneKonten(tx, positionen);
  await sperreKostenstellen(tx, positionen);
  await schreibePositionen(tx, neu.id, positionen);
  await copyBelegangaben(tx, alt.id, neu.id, positionen);
  await tx
    .update(schema.documents)
    .set({
      payment: alt.payment,
      supplierContactId: neu.supplierContactId ?? alt.supplierContactId,
      supplierName: neu.supplierName || alt.supplierName,
      supplierUstId: neu.supplierUstId || alt.supplierUstId,
      note: neu.note || alt.note,
      asset: neu.asset ?? alt.asset,
      furtherAssets: neu.furtherAssets ?? alt.furtherAssets,
      updatedAt: new Date(),
    })
    .where(eq(schema.documents.id, neu.id));
  // Eine Angabe am neuen Beleg selbst geht vor
  if (neu.vorsteuerAnteil === null) await setzeAnteile(tx, neu.id, { beleg, saetze });
}

/** Was der Dialog vor dem Ersetzen zeigt: beide Belege, die Zahlungen des alten und was dem Storno im Weg steht */
export async function ersatzAngaben(altId: string, neuId: string) {
  const [alt, neu] = [await lade(db, altId), await lade(db, neuId)];
  const kurz = ({ id, supplierName, invoiceNumber, documentDate, gross }: Document) => ({ id, supplierName, invoiceNumber, documentDate, gross });
  return {
    alt: { ...kurz(alt), gebucht: alt.lockedAt !== null },
    neu: kurz(neu),
    /** Beträge und Datum stammen aus der neuen Datei. Bei einem PDF ohne Rechnungsdaten sind es noch die des alten Belegs */
    gelesen: istERechnung(neu),
    zuordnungen: alt.lockedAt && alt.payment === "bank" ? await documentBankAllocations(altId) : [],
    probleme: alt.lockedAt ? await stornoHindernisse(alt, today()) : [],
    /** Warum der neue Beleg erst einmal ein Entwurf bleibt */
    nurEntwurf: alt.lockedAt ? await db.transaction((tx) => nurEntwurf(tx, alt)) : null,
  };
}
export type ErsatzAngaben = Awaited<ReturnType<typeof ersatzAngaben>>;

export interface Ersatz {
  neuId: string;
  gebucht: boolean;
  /** Was die Person noch tun muss, etwa ein Rest an der Zahlung */
  hinweis: string | null;
}

/**
 * `buchen`: den neuen Beleg gleich buchen und die Zahlung wieder zuordnen. Ohne bleibt er ein Entwurf, und die Umsätze der
 * alten Buchung sind offen; ebenso, wenn sich der private oder der abziehbare Teil nicht sicher übernehmen lässt (nurEntwurf). `allocationIds` bestätigt wie beim Storno genau die Zuordnungen, die der Dialog gezeigt hat.
 */
export async function ersetzeBeleg(
  actor: string,
  altId: string,
  neuId: string,
  { buchen, allocationIds }: { buchen: boolean; allocationIds: string[] },
): Promise<Ersatz> {
  if (altId === neuId) throw new DocumentError("Ein Beleg kann sich nicht selbst ersetzen.");
  const alt = await lade(db, altId);
  if (!alt.lockedAt) {
    await withActor(actor, async (tx) => uebernehmeKontierung(tx, alt, await offen(tx, neuId)));
    if (!alt.abgelegtAm) await ablegenDocument(actor, altId, "ersetzt durch eine korrigierte Rechnung");
    return { neuId, gebucht: false, hinweis: null };
  }
  return withActor(actor, async (tx) => {
    const zuordnungen = allocationIds.length > 0 ? await documentBankAllocations(altId, tx) : [];
    const neu = await offen(tx, neuId);
    const grund = await nurEntwurf(tx, alt);
    await uebernehmeKontierung(tx, alt, neu);
    await cancelDocumentIn(tx, altId, { reason: "Ersetzt durch eine korrigierte Rechnung", allocationIds }, today());
    const [schon] = await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.replacesDocumentId, altId));
    if (schon && schon.id !== neuId) throw new DocumentError("Der Beleg ist schon neu erfasst. Öffne die Neuerfassung und ergänze dort die Datei.");
    await tx.update(schema.documents).set({ replacesDocumentId: altId, updatedAt: new Date() }).where(eq(schema.documents.id, neuId));
    if (!buchen || grund) {
      const zahlung = zuordnungen.length > 0 ? "Die Zahlung ist wieder offen. Ordne sie nach dem Buchen zu." : null;
      return { neuId, gebucht: false, hinweis: [grund, zahlung].filter(Boolean).join(" ") || null };
    }
    await bookDocumentIn(tx, neuId);
    return { neuId, gebucht: true, hinweis: await zahlungenUmhaengen(tx, neuId, zuordnungen) };
  });
}

async function offen(tx: Tx, id: string): Promise<Document> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id)).for("update");
  if (!doc) throw new DocumentError("Die korrigierte Rechnung gibt es nicht mehr.");
  if (doc.lockedAt) throw new DocumentError("Die korrigierte Rechnung ist schon gebucht.");
  if (doc.replacesDocumentId) throw new DocumentError("Dieser Beleg ersetzt schon einen anderen.");
  return doc;
}

/** Dieselben Umsätze noch einmal zuordnen, höchstens bis zum neuen Betrag; eine Aufteilung stellt niemand sicher wieder her */
async function zahlungenUmhaengen(tx: Tx, neuId: string, zuordnungen: Awaited<ReturnType<typeof documentBankAllocations>>): Promise<string | null> {
  if (zuordnungen.length === 0) return null;
  if (zuordnungen.some((z) => z.splitId)) return "Die Zahlung war aufgeteilt. Ordne sie im Bankabgleich neu zu.";
  const neu = await lade(tx, neuId);
  if (neu.payment !== "bank") return null;
  // let: Jede Zuordnung verbraucht einen Teil des offenen Betrags
  let rest = documentOpen(neu.gross, 0);
  for (const z of zuordnungen) {
    if (Math.sign(z.amount) !== Math.sign(rest)) continue;
    const amount = Math.sign(rest) * Math.min(Math.abs(rest), Math.abs(z.amount));
    if (amount === 0) break;
    await allocateIn(tx, { kind: "document", transactionId: z.transactionId, documentId: neuId, amount });
    rest -= amount;
  }
  const alt = zuordnungen.reduce((s, z) => s + z.amount, 0);
  const differenz = documentOpen(neu.gross, 0) - alt;
  if (differenz === 0) return null;
  return Math.abs(alt) > Math.abs(documentOpen(neu.gross, 0))
    ? `Du hast ${formatEuro(Math.abs(differenz))} mehr bezahlt, als die korrigierte Rechnung verlangt. Der Rest der Zahlung ist im Bankabgleich offen.`
    : `Die korrigierte Rechnung ist ${formatEuro(Math.abs(differenz))} höher als die Zahlung. Dieser Betrag ist noch offen.`;
}

export interface Vorgaenger {
  id: string;
  invoiceNumber: string;
  documentDate: string | null;
  gross: number;
  gebucht: boolean;
  /** Die neue Rechnung nennt die alte selbst (BT-25), statt dass nur Lieferant und Betrag passen */
  genannt: boolean;
}

/**
 * Welchen Beleg eine offene Rechnung wohl korrigiert: die in der Datei genannte Nummer desselben Lieferanten, sonst derselbe
 * Betrag desselben Lieferanten, wenn dort eine Korrektur angefordert ist. Ein gleicher Betrag allein genügt nicht, sonst
 * käme jede Monatsrechnung in Frage.
 */
export async function moeglicherVorgaenger(doc: Document): Promise<Vorgaenger | null> {
  if (doc.lockedAt || doc.replacesDocumentId || doc.abgelegtAm || !doc.supplierName) return null;
  const { documents, documentCancellations } = schema;
  const lieferant = doc.supplierContactId ? eq(documents.supplierContactId, doc.supplierContactId) : eq(documents.supplierName, doc.supplierName);
  const andere = await db
    .select({
      id: documents.id,
      invoiceNumber: documents.invoiceNumber,
      documentDate: documents.documentDate,
      gross: documents.gross,
      lockedAt: documents.lockedAt,
      angefordert: belegAnforderungen.id,
    })
    .from(documents)
    .leftJoin(documentCancellations, eq(documentCancellations.documentId, documents.id))
    .leftJoin(belegAnforderungen, eq(belegAnforderungen.documentId, documents.id))
    .where(and(lieferant, ne(documents.id, doc.id), isNull(documentCancellations.id), isNull(documents.abgelegtAm), isNull(documents.recurringDocumentId)))
    .orderBy(asc(documents.documentDate));
  const genannt = (doc.extraction?.precedingInvoices as { number?: string }[] | undefined)?.map((v) => schlicht(v.number ?? "")) ?? [];
  const bezug = andere.find((a) => a.invoiceNumber && genannt.includes(schlicht(a.invoiceNumber)));
  const treffer = bezug ?? andere.find((a) => a.angefordert !== null && a.gross === doc.gross);
  if (!treffer) return null;
  const { lockedAt, angefordert: _angefordert, ...beleg } = treffer;
  return { ...beleg, gebucht: lockedAt !== null, genannt: bezug !== undefined };
}

const schlicht = (nummer: string) => nummer.replace(/\s/g, "").toLowerCase();
