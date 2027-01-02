import { and, asc, eq, ne } from "drizzle-orm";
import { lockFilesFirst } from "../../../datei-entfernen.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { mailContentFiles, mailContents } from "../../../db/openbuch/mail.ts";
import { loadFile, sha256Of, storeFile } from "../../../storage.ts";
import type { Message } from "../mail.ts";

/*
 * Was an Kunden und Lieferanten hinausging, bleibt mit Text und Anhängen am Beleg: Abgesandte Geschäftsbriefe sind aufzubewahren
 * (§ 147 Abs. 1 Nr. 3 AO, § 257 Abs. 1 Nr. 3 HGB). Test-Mails, Erinnerungen und die Codes des Kundenportals gehören nicht dazu.
 */

const BRIEFE: ReadonlySet<Message["kind"]> = new Set([
  "rechnung",
  "mahnung",
  "ruecknahme",
  "angebot",
  "nachfassen",
  "uebersicht",
  "ratenzahlung",
  "auftragsbestaetigung",
  "lieferschein",
  "entwurf",
  "belegkorrektur",
]);

/** Ein Kundenlink öffnet den Beleg ohne Anmeldung; gespeichert wird er nirgends im Klartext (kundenlinks/mail-link.ts) */
export const ohneKundenlinks = (text: string) => text.replace(/(\/k\/)[\w-]{20,}/g, "$1…");

interface Inhalt {
  bodySha256: string;
  dateien: Omit<typeof mailContentFiles.$inferInsert, "mailId">[];
}

const alsBytes = (inhalt: Buffer | string) => (typeof inhalt === "string" ? new TextEncoder().encode(inhalt) : inhalt);

/** Legt Text und Anhänge als Dateien ab. Vor der ersten Zeile im Protokoll: Hochladen sperrt auch erst die Datei und dann die Hash-Kette */
export async function inhaltAblegen(tx: Tx, { kind, text, attachments = [] }: Message): Promise<Inhalt | null> {
  if (!BRIEFE.has(kind)) return null;
  const abzulegen = [ohneKundenlinks(text), ...attachments.map((a) => a.content)].map((inhalt) => {
    const bytes = alsBytes(inhalt);
    return { bytes, sha256: sha256Of(bytes) };
  });
  await lockFilesFirst(tx, abzulegen);
  for (const { bytes } of abzulegen) await storeFile(bytes);
  const [body, ...dateien] = abzulegen;
  return {
    bodySha256: body!.sha256,
    dateien: attachments.map(({ filename, contentType, herkunft = "beleg" }, i) => {
      const { bytes, sha256 } = dateien[i]!;
      return { position: i + 1, filename, mimeType: contentType, sha256, size: bytes.byteLength, herkunft };
    }),
  };
}

/** Text, Beleg und Anhänge zur Zeile des Protokolls; bei mehreren Mahnungen in einer E-Mail steht sie an jeder */
export async function inhaltFesthalten(tx: Tx, id: string, message: Message, { bodySha256, dateien, ungewiss }: Inhalt & { ungewiss: boolean }) {
  const { orderConfirmationId = null, lieferscheinId = null, entwurfId = null } = message;
  await tx.insert(mailContents).values({ id, bodySha256, ungewiss, orderConfirmationId, deliveryNoteId: lieferscheinId, draftId: entwurfId });
  if (dateien.length > 0) await tx.insert(mailContentFiles).values(dateien.map((datei) => ({ ...datei, mailId: id })));
}

/** Eine E-Mail zum Verkauf, wie sie hinausging; null bei Zeilen aus der Zeit davor. `angebot`: Vertrieb darf nur diese sehen, die Auftragsbestätigung auf Abruf (#4386) nicht */
export async function gesendeteMail(id: string) {
  const { mailLog, quotes } = schema;
  const [mail] = await db
    .select({
      subject: mailLog.subject,
      recipient: mailLog.recipient,
      cc: mailLog.cc,
      kind: mailLog.kind,
      bodySha256: mailContents.bodySha256,
      quoteId: mailLog.quoteId,
      quoteDraftId: quotes.id,
    })
    .from(mailContents)
    .innerJoin(mailLog, eq(mailLog.id, mailContents.id))
    .leftJoin(quotes, eq(quotes.id, mailContents.draftId))
    .where(and(eq(mailContents.id, id), ne(mailLog.kind, "belegkorrektur")));
  if (!mail) return null;
  const { kind, quoteId, quoteDraftId, bodySha256, ...inhalt } = mail;
  const body = new TextDecoder().decode(await loadFile(bodySha256));
  const dateien = await db
    .select({
      position: mailContentFiles.position,
      filename: mailContentFiles.filename,
      size: mailContentFiles.size,
      herkunft: mailContentFiles.herkunft,
    })
    .from(mailContentFiles)
    .where(eq(mailContentFiles.mailId, id))
    .orderBy(asc(mailContentFiles.position));
  return { ...inhalt, body, angebot: kind !== "auftragsbestaetigung" && (quoteId !== null || quoteDraftId !== null), dateien };
}

/** Ein Anhang der gesendeten E-Mail */
export async function loadGesendeteDatei(mailId: string, position: number) {
  const f = mailContentFiles;
  const [datei] = await db
    .select({ filename: f.filename, mimeType: f.mimeType, sha256: f.sha256, herkunft: f.herkunft })
    .from(f)
    .where(and(eq(f.mailId, mailId), eq(f.position, position)));
  if (!datei) return null;
  const { sha256, ...angaben } = datei;
  return { ...angaben, laden: () => loadFile(sha256) };
}
