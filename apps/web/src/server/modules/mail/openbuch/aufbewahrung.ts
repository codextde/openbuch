import { and, inArray, lte, sql } from "drizzle-orm";
import { removeFiles, unusedFiles } from "../../../datei-entfernen.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { mailContentFiles, mailContents } from "../../../db/openbuch/mail.ts";

/*
 * Kopien gesendeter E-Mails nach ihrer Frist: sechs Jahre nach Ende des Jahres, in dem sie hinausgingen (§ 147 Abs. 3 und 4 AO,
 * § 257 Abs. 4 und 5 HGB). OpenBuch schlägt das Löschen nur vor; vor Ablauf lehnt die Datenbank es ab (mahnen_0002_mail.sql).
 */

const { mailLog } = schema;
const jahr = sql<number>`extract(year from ${mailLog.createdAt} at time zone 'Europe/Berlin')::int`;
const abgelaufen = sql`${jahr} + 6 < extract(year from now() at time zone 'Europe/Berlin')`;

/** Wie viele Kopien ihre Frist hinter sich haben und bis zu welchem Jahr sie reichen; null = keine */
export async function abgelaufeneMails(): Promise<{ anzahl: number; bis: number } | null> {
  const [stand] = await db
    .select({ anzahl: sql<number>`count(*)::int`, bis: sql<number | null>`max(${jahr})` })
    .from(mailContents)
    .innerJoin(mailLog, sql`${mailLog.id} = ${mailContents.id}`)
    .where(abgelaufen);
  return stand?.bis ? { anzahl: stand.anzahl, bis: stand.bis } : null;
}

/** Löscht Text und Anhänge bis zum angezeigten Jahr; das Protokoll, wann welche E-Mail an wen ging, bleibt */
export async function loescheAbgelaufeneMails(actor: string, bis: number): Promise<number> {
  const { anzahl, unbenutzt } = await withActor(actor, async (tx) => {
    const faellig = tx
      .select({ id: mailLog.id })
      .from(mailLog)
      .where(and(abgelaufen, lte(jahr, bis)));
    const dateien = await tx.delete(mailContentFiles).where(inArray(mailContentFiles.mailId, faellig)).returning({ sha256: mailContentFiles.sha256 });
    const texte = await tx.delete(mailContents).where(inArray(mailContents.id, faellig)).returning({ sha256: mailContents.bodySha256 });
    return { anzahl: texte.length, unbenutzt: await unusedFiles(tx, [...new Set([...dateien, ...texte].map((d) => d.sha256))]) };
  });
  await removeFiles(unbenutzt);
  return anzahl;
}
