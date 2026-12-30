import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../../db/index.ts";
import { geplanteUnterlagen } from "../../../db/openbuch/mail-dateien.ts";
import { MailError, MAX_ANHAENGE, mitZusatz, type VersandDatei } from "../../mail/index.ts";
import { loadContactFile } from "../../stammdaten/index.ts";

/*
 * Unterlagen des Kontakts, die mit einer E-Mail zu seinem Dokument mitgehen, sofort oder zum geplanten Termin. Word-, Excel-
 * und PowerPoint-Dateien bleiben am Kontakt: Viele Postfächer weisen sie ab.
 */

const f = schema.contactFiles;
const VERSENDBAR = ["application/pdf", "image/jpeg", "image/png"];

/** Wozu eine E-Mail gehört, wie im Versandformular; bei der Übersicht offener Rechnungen ist `id` der Kontakt */
export interface MailZiel {
  kind: "rechnung" | "mahnung" | "angebot" | "nachfassen" | "uebersicht" | "ratenzahlung";
  id: string;
}

const KONTAKT = {
  rechnung: (id: string) => sql`select haben_openbuch_kontakt(id, contact_id) as kontakt from invoices where id = ${id}`,
  angebot: (id: string) => sql`select haben_openbuch_kontakt(id, contact_id) as kontakt from quotes where id = ${id}`,
  mahnung: (id: string) =>
    sql`select haben_openbuch_kontakt(i.id, i.contact_id) as kontakt from dunnings d join invoices i on i.id = d.invoice_id where d.id = ${id}`,
  ratenzahlung: (id: string) =>
    sql`select haben_openbuch_kontakt(i.id, i.contact_id) as kontakt from installment_plans p join invoices i on i.id = p.invoice_id where p.id = ${id}`,
};

async function kontaktVon({ kind, id }: MailZiel): Promise<string | null> {
  if (kind === "uebersicht") return id;
  const [zeile] = await db.execute<{ kontakt: string | null }>(KONTAKT[kind === "nachfassen" ? "angebot" : kind](id));
  return zeile?.kontakt ?? null;
}

/** Zur Auswahl im Versandformular, das jüngste Datum zuerst */
export async function unterlagenFuerMail(ziel: MailZiel) {
  const kontakt = await kontaktVon(ziel);
  if (!kontakt) return [];
  return db
    .select({ id: f.id, label: f.label, filename: f.filename, date: f.date, size: f.size })
    .from(f)
    .where(sql`${f.contactId} = ${kontakt} and ${inArray(f.mimeType, VERSENDBAR)}`)
    .orderBy(sql`${f.date} desc, ${f.createdAt} desc, ${f.id} desc`);
}

const FEHLT = "Eine gewählte Unterlage liegt nicht mehr am Kontakt. Öffne das Formular neu und wähle sie noch einmal.";

/** Nur Unterlagen des Kontakts, zu dem das Dokument gehört */
async function pruefeUnterlagen(ziel: MailZiel, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const erlaubt = new Map((await unterlagenFuerMail(ziel)).map(({ id, size }) => [id, size]));
  if (ids.some((id) => !erlaubt.has(id))) throw new MailError(FEHLT);
  if (ids.reduce((summe, id) => summe + erlaubt.get(id)!, 0) > MAX_ANHAENGE) throw new MailError("Die gewählten Unterlagen sind zusammen größer als 20 MB.");
}

async function ladeUnterlagen(ids: readonly string[]): Promise<VersandDatei[]> {
  const dateien: VersandDatei[] = [];
  for (const id of ids) {
    const datei = await loadContactFile(id);
    if (!datei) throw new MailError(FEHLT);
    dateien.push({ filename: datei.filename, content: Buffer.from(datei.bytes), contentType: datei.mimeType, herkunft: "unterlage" });
  }
  return dateien;
}

/** Sendet mit Unterlagen des Kontakts und Dateien, die nur in dieser E-Mail stehen */
export async function mitUnterlagen<T>(ziel: MailZiel, ids: readonly string[], einmalig: readonly VersandDatei[], senden: () => Promise<T>): Promise<T> {
  await pruefeUnterlagen(ziel, ids);
  return mitZusatz([...(await ladeUnterlagen(ids)), ...einmalig], senden);
}

const planung = new AsyncLocalStorage<readonly string[]>();

/** Plant den Versand in `planen` mit diesen Unterlagen; planMail trägt sie mit dem Termin ein */
export async function planeMitUnterlagen<T>(ziel: MailZiel, ids: readonly string[], planen: () => Promise<T>): Promise<T> {
  await pruefeUnterlagen(ziel, ids);
  return planung.run(ids, planen);
}

/** Ersetzt die Unterlagen eines geplanten Versands durch die gerade gewählten; wer keine Wahl mitgibt, lässt sie, wie sie sind */
export async function merkeUnterlagen(tx: Tx, scheduledMailId: string): Promise<void> {
  const gewaehlt = planung.getStore();
  if (!gewaehlt) return;
  const ids = [...new Set(gewaehlt)];
  await tx.delete(geplanteUnterlagen).where(eq(geplanteUnterlagen.scheduledMailId, scheduledMailId));
  if (ids.length > 0) await tx.insert(geplanteUnterlagen).values(ids.map((contactFileId) => ({ scheduledMailId, contactFileId })));
}

async function geplanteUnterlagenVon(scheduledMailId: string): Promise<string[]> {
  const zeilen = await db
    .select({ id: geplanteUnterlagen.contactFileId })
    .from(geplanteUnterlagen)
    .where(eq(geplanteUnterlagen.scheduledMailId, scheduledMailId));
  return zeilen.map(({ id }) => id);
}

/** Was beim Planen gewählt war, damit das Formular es beim Ändern wieder zeigt */
export async function geplanteUnterlagenZu({ kind, id }: MailZiel): Promise<string[]> {
  if (kind !== "rechnung" && kind !== "angebot") return [];
  const m = schema.scheduledMails;
  const [offen] = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(kind === "rechnung" ? m.invoiceId : m.quoteId, id), inArray(m.status, ["planned", "failed", "unresolved"])));
  return offen ? geplanteUnterlagenVon(offen.id) : [];
}

/** Zum Termin: Fehlt inzwischen eine Unterlage, geht die E-Mail nicht ohne sie hinaus */
export const mitGeplantenUnterlagen = async <T>(scheduledMailId: string, senden: () => Promise<T>): Promise<T> =>
  mitZusatz(await ladeUnterlagen(await geplanteUnterlagenVon(scheduledMailId)), senden);
