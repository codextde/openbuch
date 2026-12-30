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
  "bestaetigung",
  "lieferschein",
  "entwurf",
  "belegkorrektur",
]);

/** Ein Kundenlink öffnet den Beleg ohne Anmeldung; gespeichert wird er nirgends im Klartext (kundenlinks/mail-link.ts) */
const ohneKundenlinks = (text: string) => text.replace(/(\/k\/)[\w-]{20,}/g, "$1…");

/** Legt die Anhänge ab. Vor der ersten Zeile im Protokoll: Hochladen sperrt auch erst die Datei und dann die Hash-Kette */
export async function anhaengeAblegen(tx: Tx, { kind, attachments = [] }: Message) {
  if (!BRIEFE.has(kind)) return [];
  const dateien = attachments.map((a) => {
    const bytes = typeof a.content === "string" ? new TextEncoder().encode(a.content) : a.content;
    return { bytes, filename: a.filename, mimeType: a.contentType, sha256: sha256Of(bytes), size: bytes.byteLength };
  });
  await lockFilesFirst(tx, dateien);
  for (const { bytes } of dateien) await storeFile(bytes);
  return dateien.map(({ bytes: _, ...datei }, i) => ({ ...datei, position: i + 1 }));
}

/** Text, Beleg und Anhänge zu den Zeilen des Protokolls; bei mehreren Mahnungen in einer E-Mail steht sie an jeder */
export async function inhaltFesthalten(tx: Tx, mailIds: readonly string[], message: Message, dateien: Awaited<ReturnType<typeof anhaengeAblegen>>) {
  if (!BRIEFE.has(message.kind)) return;
  const { auftragsbestaetigungId = null, lieferscheinId = null, entwurfId = null } = message;
  for (const id of mailIds) {
    await tx.insert(mailContents).values({
      id,
      body: ohneKundenlinks(message.text),
      orderConfirmationId: auftragsbestaetigungId,
      deliveryNoteId: lieferscheinId,
      draftId: entwurfId,
    });
    if (dateien.length > 0) await tx.insert(mailContentFiles).values(dateien.map((datei) => ({ ...datei, mailId: id })));
  }
}

/** Eine E-Mail zum Verkauf, wie sie hinausging; null bei Zeilen aus der Zeit davor. `angebot`: Vertrieb darf nur diese sehen */
export async function gesendeteMail(id: string) {
  const { mailLog, quotes } = schema;
  const [mail] = await db
    .select({
      subject: mailLog.subject,
      recipient: mailLog.recipient,
      cc: mailLog.cc,
      body: mailContents.body,
      quoteId: mailLog.quoteId,
      quoteDraftId: quotes.id,
    })
    .from(mailContents)
    .innerJoin(mailLog, eq(mailLog.id, mailContents.id))
    .leftJoin(quotes, eq(quotes.id, mailContents.draftId))
    .where(and(eq(mailContents.id, id), ne(mailLog.kind, "belegkorrektur")));
  if (!mail) return null;
  const { quoteId, quoteDraftId, ...inhalt } = mail;
  const dateien = await db
    .select({ position: mailContentFiles.position, filename: mailContentFiles.filename, size: mailContentFiles.size })
    .from(mailContentFiles)
    .where(eq(mailContentFiles.mailId, id))
    .orderBy(asc(mailContentFiles.position));
  return { ...inhalt, angebot: quoteId !== null || quoteDraftId !== null, dateien };
}

/** Ein Anhang der gesendeten E-Mail */
export async function loadGesendeteDatei(mailId: string, position: number) {
  const f = mailContentFiles;
  const [datei] = await db
    .select({ filename: f.filename, mimeType: f.mimeType, sha256: f.sha256 })
    .from(f)
    .where(and(eq(f.mailId, mailId), eq(f.position, position)));
  return datei ? { filename: datei.filename, mimeType: datei.mimeType, bytes: await loadFile(datei.sha256) } : null;
}
