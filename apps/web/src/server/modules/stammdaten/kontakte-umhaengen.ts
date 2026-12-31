import { and, eq, isNull, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { amazonEinkauf } from "../../db/openbuch/amazon-einkauf.ts";
import { kontaktVorschlaege } from "../../db/openbuch/api.ts";
import { dauereinnahmen } from "../../db/openbuch/belege.ts";
import { belegKontakte, kontaktAliase, kontaktangaben, lieferantenErkennung } from "../../db/openbuch/kontakte.ts";
import { aufgaben } from "../../db/openbuch/kontaktpflege.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { ueberweisungen, ueberweisungsvorlagen } from "../../db/openbuch/zahlungen.ts";

/*
 * Was beim Zusammenführen zweier Kontakte zum bleibenden wandert (kontakte-zusammenfuehren.ts) und was stehen bleibt:
 * Festgeschriebenes und nur Anhängbares ändert niemand mehr (GoBD Rz. 107 ff.), Lesende folgen dort dem Verweis
 * `zusammengefuehrt_in` (haben_openbuch_kontakt). Ein Test vergleicht beide Listen mit den Fremdschlüsseln auf contacts.
 */

interface Verweis {
  label: string;
  spalte: PgColumn;
  /** Nur diese Zeilen; ohne Angabe alle des Kontakts */
  nur?: SQL;
  /** Beide Kontakte dürfen dazu nur eine Zeile haben; die des bleibenden gilt, die andere bleibt am archivierten */
  jeKontaktEinmal?: PgColumn;
}

const { invoices: i, quotes: q, documents: d } = schema;

/** Position einer festgeschriebenen, nicht stornierten Rechnung; die Datenbank lehnt Änderungen daran ab */
const nichtAbgerechnet = (invoiceId: PgColumn) => sql`not exists (select 1 from ${i} r where r.id = ${invoiceId} and r.locked_at is not null
  and not exists (select 1 from ${i} s where s.kind = 'storno' and s.status = 'final' and s.corrects_id = r.id))`;

export const WANDERT: Verweis[] = [
  { label: "Rechnungsentwürfe", spalte: i.contactId, nur: isNull(i.lockedAt) },
  { label: "Angebotsentwürfe", spalte: q.contactId, nur: isNull(q.lockedAt) },
  { label: "Belege im Entwurf", spalte: d.supplierContactId, nur: isNull(d.lockedAt) },
  { label: "Lieferscheinentwürfe", spalte: schema.deliveryNoteDrafts.contactId },
  { label: "Wiederkehrende Rechnungen", spalte: schema.recurringInvoices.contactId },
  { label: "Dauerbelege", spalte: schema.recurringDocuments.supplierContactId },
  { label: "Wiederkehrende Einnahmen", spalte: dauereinnahmen.kontaktId },
  { label: "Zeiteinträge", spalte: schema.serviceEntries.contactId, nur: nichtAbgerechnet(schema.serviceEntries.invoiceId) },
  { label: "Weiterberechnungen", spalte: schema.documentRecharges.contactId, nur: nichtAbgerechnet(schema.documentRecharges.invoiceId) },
  { label: "Ansprechpartner", spalte: schema.contactPersons.contactId },
  { label: "Notizen", spalte: schema.contactNotes.contactId },
  { label: "Aufgaben", spalte: aufgaben.contactId },
  { label: "Unterlagen", spalte: schema.contactFiles.contactId, jeKontaktEinmal: schema.contactFiles.sha256 },
  { label: "Tags", spalte: schema.contactTags.contactId, jeKontaktEinmal: schema.contactTags.tagId },
  { label: "Textbausteine", spalte: schema.textBlocks.contactId },
  { label: "Rabatte an Artikeln", spalte: schema.articleDiscounts.contactId, jeKontaktEinmal: schema.articleDiscounts.articleId },
  { label: "Gelernte Namen", spalte: kontaktAliase.contactId, jeKontaktEinmal: kontaktAliase.schluessel },
  { label: "Erkannte Belege", spalte: lieferantenErkennung.contactId },
  { label: "Belege aus der Laufkundschaft", spalte: belegKontakte.contactId },
  { label: "Früher zusammengeführte Kontakte", spalte: kontaktangaben.zusammengefuehrtIn },
  { label: "Vorbereitete Überweisungen", spalte: ueberweisungen.contactId, nur: eq(ueberweisungen.status, "vorbereitet") },
  { label: "Vorlagen für Überweisungen", spalte: ueberweisungsvorlagen.contactId },
  { label: "Lieferant für Amazon Business", spalte: amazonEinkauf.contactId },
  { label: "Sonstige Posten", spalte: posten.contactId },
];

export const BLEIBT: Verweis[] = [
  { label: "Rechnungen", spalte: i.contactId, nur: sql`${i.lockedAt} is not null` },
  { label: "Angebote", spalte: q.contactId, nur: sql`${q.lockedAt} is not null` },
  { label: "Belege", spalte: d.supplierContactId, nur: sql`${d.lockedAt} is not null` },
  { label: "Auftragsbestätigungen", spalte: schema.orderConfirmations.contactId },
  { label: "Lieferscheine", spalte: schema.deliveryNotes.contactId },
  { label: "SEPA-Mandate", spalte: schema.sepaMandates.contactId },
  { label: "Erzeugte Überweisungen", spalte: ueberweisungen.contactId, nur: eq(ueberweisungen.status, "erzeugt") },
  { label: "Belege aus dem Archiv", spalte: schema.lexofficeVouchers.contactId },
  { label: "Alte Auftragsbelege", spalte: schema.legacyOrderDocuments.contactId },
  { label: "Alte Mahnungen", spalte: schema.legacyDunnings.contactId },
];

/** Bleiben ohne Hinweis am alten Kontakt: Nummernkreise je Kunde, exportierte Personenkonten, gesendete Mails und offene Vorschläge des KI-Assistenten */
export const BLEIBT_STILL: PgColumn[] = [
  i.numberContactId,
  q.numberContactId,
  schema.invoiceNumberCounters.contactId,
  schema.quoteNumberCounters.contactId,
  schema.orderConfirmationNumberCounters.contactId,
  schema.deliveryNoteNumberCounters.contactId,
  schema.datevPersonenkonten.contactId,
  kontaktangaben.datevKontakt,
  schema.mailLog.contactId,
  kontaktVorschlaege.contactId,
];

const name = (spalte: PgColumn) => sql.identifier(spalte.name);

const nichtDoppelt = ({ spalte, jeKontaktEinmal: je }: Verweis, ziel: string) =>
  je ? sql`not exists (select 1 from ${spalte.table} z where z.${name(spalte)} = ${ziel} and z.${name(je)} = ${je})` : undefined;

export interface Anzahl {
  label: string;
  anzahl: number;
}

export async function zaehlen(liste: readonly Verweis[], contactId: string, client: Db | Tx = db): Promise<Anzahl[]> {
  const anzahlen = await Promise.all(liste.map(({ spalte, nur }) => client.$count(spalte.table, and(eq(spalte, contactId), nur))));
  return liste.flatMap(({ label }, index) => (anzahlen[index]! > 0 ? [{ label, anzahl: anzahlen[index]! }] : []));
}

/** Hängt um, was änderbar ist. Die Vorgabe unter den Ansprechpartnern bleibt die des bleibenden Kontakts */
export async function umhaengen(tx: Tx, quelle: string, ziel: string): Promise<void> {
  const { contactPersons: p, inboxOutgoing, storeConnections } = schema;
  const [vorgabe] = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.contactId, ziel), p.isDefault));
  if (vorgabe)
    await tx
      .update(p)
      .set({ isDefault: false })
      .where(and(eq(p.contactId, quelle), p.isDefault));
  for (const verweis of WANDERT) {
    const { spalte, nur } = verweis;
    await tx.execute(sql`update ${spalte.table} set ${name(spalte)} = ${ziel} where ${and(eq(spalte, quelle), nur, nichtDoppelt(verweis, ziel))}`);
  }
  // Verweise in JSON ohne Fremdschlüssel (contact-loeschen.ts)
  await tx.execute(sql`update ${inboxOutgoing} set angaben = jsonb_set(angaben, '{contactId}', to_jsonb(${ziel}::text))
    where status = 'offen' and angaben ->> 'contactId' = ${quelle}`);
  await tx.execute(
    sql`update ${storeConnections} set config = jsonb_set(config, '{contactId}', to_jsonb(${ziel}::text)) where config ->> 'contactId' = ${quelle}`,
  );
}
