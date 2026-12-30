import { kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import { inArray, lte, sql } from "drizzle-orm";
import { removeFiles, unusedFiles } from "../../../datei-entfernen.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { mailContentFiles, mailContents } from "../../../db/openbuch/mail.ts";
import { today } from "../../../today.ts";

/*
 * Kopien gesendeter E-Mails nach ihrer Frist: sechs Jahre nach Ende des Jahres, in dem sie hinausgingen (§ 147 Abs. 3 und 4 AO,
 * § 257 Abs. 4 und 5 HGB). OpenBuch schlägt das Löschen nur vor; vor Ablauf lehnt die Datenbank es ab (mahnen_0002_mail.sql).
 */

const { mailLog } = schema;
const tag = sql<string>`(${mailLog.createdAt} at time zone 'Europe/Berlin')::date`;
/** Letztes Jahr, dessen E-Mails ihre Frist hinter sich haben */
const letztesJahr = () => kalenderjahr(today()) - 7;
const bisEnde = (jahr: number) => lte(tag, kalenderjahrZeitraum(jahr).bis);

/** Wie viele Kopien ihre Frist hinter sich haben und bis zu welchem Jahr sie reichen; null = keine */
export async function abgelaufeneMails(): Promise<{ anzahl: number; bis: number } | null> {
  const [stand] = await db
    .select({ anzahl: sql<number>`count(*)::int`, neueste: sql<string | null>`max(${tag})::text` })
    .from(mailContents)
    .innerJoin(mailLog, sql`${mailLog.id} = ${mailContents.id}`)
    .where(bisEnde(letztesJahr()));
  return stand?.neueste ? { anzahl: stand.anzahl, bis: kalenderjahr(stand.neueste) } : null;
}

/** Löscht Text und Anhänge bis zum angezeigten Jahr; das Protokoll, wann welche E-Mail an wen ging, bleibt */
export async function loescheAbgelaufeneMails(actor: string, bis: number): Promise<number> {
  const { anzahl, unbenutzt } = await withActor(actor, async (tx) => {
    const faellig = tx
      .select({ id: mailLog.id })
      .from(mailLog)
      .where(bisEnde(Math.min(bis, letztesJahr())));
    const dateien = await tx.delete(mailContentFiles).where(inArray(mailContentFiles.mailId, faellig)).returning({ sha256: mailContentFiles.sha256 });
    const texte = await tx.delete(mailContents).where(inArray(mailContents.id, faellig)).returning({ sha256: mailContents.bodySha256 });
    return { anzahl: texte.length, unbenutzt: await unusedFiles(tx, [...new Set([...dateien, ...texte].map((d) => d.sha256))]) };
  });
  await removeFiles(unbenutzt);
  return anzahl;
}
