import { type Cents, DIREKT_AUSGABE_KATEGORIEN, type ExpenseCategory, formatEuro } from "@haben/core";
import { buildEigenbelegPdf } from "@haben/dokumente";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { bankOpenAmountSql } from "../../db/bank-open.ts";
import { belegUmsatz } from "../../db/openbuch/bankabgleich.ts";
import { offeneGebuehren } from "../bank/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { deleteDocument } from "./ablegen.ts";
import type { UploadOptions } from "./beleg-anlegen.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { updateDocumentIn } from "./beleg-speichern.ts";
import { bookDocumentWithTransaction } from "./beleg-zuordnen.ts";
import { DocumentError } from "./document-error.ts";
import { uploadDocument } from "./documents.ts";
import { merkeEigenbeleg } from "./openbuch/eigenbeleg-steuer.ts";
import { supplierCategory } from "./vorschlaege.ts";
import { lieferantenKontakt } from "./vorlage-aus-umsatz.ts";

/*
 * Beleg vom Bankumsatz aus: hochladen oder, wenn es keinen gibt, einen Eigenbeleg schreiben. Der Umsatz bleibt am Beleg
 * gemerkt (openbuch_beleg_umsatz), damit „Buchen und zuordnen“ ihn findet; gebucht wird erst dort.
 */

interface Umsatz {
  id: string;
  bookingDate: string;
  amount: Cents;
  open: Cents;
  counterpartyName: string;
  counterpartyIban: string | null;
  purpose: string;
  currency: string;
  konto: string;
}

async function ladeUmsatz(id: string): Promise<Umsatz> {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const [umsatz] = await db
    .select({
      id: t.id,
      bookingDate: t.bookingDate,
      amount: t.amount,
      open: bankOpenAmountSql.mapWith(Number),
      counterpartyName: t.counterpartyName,
      counterpartyIban: t.counterpartyIban,
      purpose: t.purpose,
      currency: t.currency,
      konto: a.name,
    })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(eq(t.id, id));
  if (!umsatz) throw new DocumentError("Umsatz nicht gefunden.");
  if (umsatz.amount >= 0) throw new DocumentError("Zu einem Eingang gehört eine Rechnung, kein Beleg über eine Ausgabe.");
  if (umsatz.open === 0) throw new DocumentError("Der Umsatz ist schon zugeordnet.");
  return umsatz;
}

/** Der Lieferant zur Gegenpartei: über die IBAN, sonst der einzige mit genau diesem Namen */
async function lieferantZu({ counterpartyIban, counterpartyName }: Pick<Umsatz, "counterpartyIban" | "counterpartyName">) {
  const nachIban = await lieferantenKontakt(null, counterpartyIban);
  const name = counterpartyName.trim().toLowerCase();
  if (nachIban || !name) return nachIban;
  const c = schema.contacts;
  const gleiche = await db
    .select({ id: c.id, name: c.name, ustId: c.ustId })
    .from(c)
    .where(and(eq(c.isSupplier, true), isNull(c.archivedAt), sql`lower(btrim(${c.name})) = ${name}`))
    .limit(2);
  return gleiche.length === 1 ? gleiche[0]! : null;
}

/** Felder aus dem Umsatz für einen Beleg, den niemand ausliest. Ohne Umsatzsteuer: Was der Beleg nicht ausweist, erfindet OpenBuch nicht */
async function felderAusUmsatz(umsatz: Umsatz): Promise<DocumentInput> {
  const lieferant = await lieferantZu(umsatz);
  const supplierName = (lieferant?.name ?? umsatz.counterpartyName).slice(0, 200);
  const supplierUstId = lieferant?.ustId ?? "";
  // Zu einer Gebühr gehört die Rechnung über den ganzen Monat
  const gebuehren = await offeneGebuehren(umsatz.id);
  const betrag = gebuehren ? -gebuehren.summe : -umsatz.open;
  const gelernt = await supplierCategory({ supplierName, supplierUstId, supplierContactId: lieferant?.id ?? null });
  return {
    supplierName,
    supplierUstId,
    supplierContactId: lieferant?.id ?? null,
    invoiceNumber: "",
    documentDate: gebuehren?.letzterTag ?? umsatz.bookingDate,
    dueDate: null,
    payment: "bank",
    note: "",
    reverseCharge: gebuehren?.steuer ?? null,
    statedGross: betrag,
    amounts: [],
    positions: [{ category: gelernt?.category ?? (gebuehren ? "geldverkehr" : null), taxRate: gebuehren?.steuer ? 1900 : 0, net: betrag, description: "" }],
  };
}

/** Füllt einen Beleg, den niemand ausliest, aus seinem Umsatz vor */
export async function fuelleAusUmsatz(actor: string, documentId: string, transactionId: string): Promise<void> {
  const umsatz = await ladeUmsatz(transactionId);
  if (umsatz.currency !== "EUR") return;
  const felder = await felderAusUmsatz(umsatz);
  await withActor(actor, (tx) => updateDocumentIn(tx, documentId, felder));
}

export interface BelegZumUmsatz {
  id: string;
  /** Dieselbe Datei lag schon da; der Umsatz zeigt dann auf jenen Beleg */
  duplicate: boolean;
  /** Umsatz, an dem der Beleg danach hängt */
  verbundenMit: string;
}

/** Legt die Datei als Beleg ab und merkt den Umsatz. Liest sie niemand aus, füllt OpenBuch die Felder aus dem Umsatz vor */
export async function ladeBelegZumUmsatz(
  actor: string,
  transactionId: string,
  file: { bytes: Uint8Array; filename: string },
  { verbindungBehalten = false, ...options }: Pick<UploadOptions, "background"> & { verbindungBehalten?: boolean } = {},
): Promise<BelegZumUmsatz> {
  const umsatz = await ladeUmsatz(transactionId);
  const { id, duplicate } = await uploadDocument(actor, file, options);
  const d = schema.documents;
  const [doc] = await db
    .select({ status: d.status, extractionStatus: d.extractionStatus, extractedBy: d.extractedBy, supplierName: d.supplierName, gross: d.gross })
    .from(d)
    .where(eq(d.id, id));
  if (doc?.status === "gebucht") {
    throw new DocumentError(
      `Diese Datei liegt schon als gebuchter Beleg${doc.supplierName ? ` von ${doc.supplierName}` : ""} in OpenBuch. Wähle ihn in der Liste der offenen Belege.`,
    );
  }
  const ungelesen = !duplicate && doc?.extractedBy === null && doc.extractionStatus === "keine";
  const felder = ungelesen && umsatz.currency === "EUR" ? await felderAusUmsatz(umsatz) : null;
  const verbundenMit = await withActor(actor, async (tx) => {
    if (felder) await updateDocumentIn(tx, id, felder);
    const [verbindung] = await tx
      .insert(belegUmsatz)
      .values({ documentId: id, transactionId })
      .onConflictDoUpdate({ target: belegUmsatz.documentId, set: { transactionId: verbindungBehalten ? belegUmsatz.transactionId : transactionId } })
      .returning({ transactionId: belegUmsatz.transactionId });
    return verbindung!.transactionId;
  });
  return { id, duplicate, verbundenMit };
}

export const eigenbelegSchema = z.object({
  transactionId: z.uuid(),
  empfaenger: z.string().trim().min(1, "Gib an, wer das Geld bekommen hat.").max(200),
  wofuer: z.string().trim().min(1, "Gib an, wofür das Geld war.").max(200),
  grund: z.string().trim().min(1, "Gib an, warum es keinen Beleg gibt.").max(500),
  kategorie: z.enum(DIREKT_AUSGABE_KATEGORIEN as [ExpenseCategory, ...ExpenseCategory[]]),
  ownAccountId: z.uuid().nullable().default(null),
  kost1Id: z.uuid().nullable().default(null),
  kost2Id: z.uuid().nullable().default(null),
});

/**
 * Schreibt einen Eigenbeleg zum Umsatz, bucht ihn ohne Vorsteuer und ordnet ihn zu. Scheitert das Buchen, etwa in einem
 * abgeschlossenen Jahr, bleibt kein halber Beleg liegen.
 */
export async function eigenbelegZumUmsatz(user: { id: string; name: string }, input: z.infer<typeof eigenbelegSchema>): Promise<{ id: string }> {
  const umsatz = await ladeUmsatz(input.transactionId);
  if (umsatz.open !== umsatz.amount) throw new DocumentError("Der Umsatz ist schon teilweise zugeordnet. Ein Eigenbeleg geht nur über den ganzen Betrag.");
  const { empfaenger, wofuer, grund, kategorie, ownAccountId, kost1Id, kost2Id } = input;
  const betrag = -umsatz.amount;
  const firma = await loadCompany();
  const zahlung = `${umsatz.konto}, Abbuchung am ${formatDate(umsatz.bookingDate)}`;
  const datum = umsatz.bookingDate;
  const bytes = await buildEigenbelegPdf({ firma, datum, betrag, empfaenger, wofuer, grund, zahlung, erstelltAm: new Date(), erstelltVon: user.name });
  const fields: DocumentInput = {
    supplierName: empfaenger,
    supplierUstId: "",
    supplierContactId: null,
    invoiceNumber: "",
    documentDate: datum,
    dueDate: null,
    payment: "bank",
    note: `Eigenbeleg über ${formatEuro(betrag)}: ${grund}`,
    amounts: [],
    positions: [{ category: kategorie, ownAccountId, kost1Id, kost2Id, taxRate: 0, net: betrag, description: wofuer }],
  };
  await withActor(user.id, (tx) => merkeEigenbeleg(tx, bytes));
  const { id } = await uploadDocument(user.id, { bytes, filename: `Eigenbeleg-${datum}.pdf` }, { fields });
  try {
    const [stand] = await db.select({ updatedAt: schema.documents.updatedAt }).from(schema.documents).where(eq(schema.documents.id, id));
    await bookDocumentWithTransaction(user.id, { id, version: stand!.updatedAt.toISOString(), transactionId: umsatz.id });
  } catch (error) {
    await deleteDocument(user.id, id);
    throw error;
  }
  return { id };
}

/** Hochgeladene, noch nicht gebuchte Belege zu einem Umsatz */
export async function offeneBelegeZumUmsatz(transactionId: string) {
  const d = schema.documents;
  return db
    .select({ id: d.id, supplierName: d.supplierName, filename: d.filename, gross: d.gross })
    .from(belegUmsatz)
    .innerJoin(d, eq(d.id, belegUmsatz.documentId))
    .where(and(eq(belegUmsatz.transactionId, transactionId), eq(d.status, "neu"), isNull(d.abgelegtAm)))
    .orderBy(d.uploadedAt);
}
