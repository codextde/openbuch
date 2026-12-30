import { MAIL_TEMPLATE_KINDS, type MailLanguage, type MailTemplateKind } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, lt, notInArray, type SQL, sql } from "drizzle-orm";
import { removeFiles, unusedFiles } from "../../../datei-entfernen.ts";
import { gepruefteDateiAblegen, type HochgeladeneDatei, pdfOderBildPruefen } from "../../../datei-pruefen.ts";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { mailFiles as t, scheduledMailZusatz } from "../../../db/openbuch/mail.ts";
import { loadFile } from "../../../storage.ts";
import { MailError } from "../errors.ts";

/*
 * Dateien für den Versand: Anhänge einer Vorlage (Art und Sprache, dazu eine benannte Vorlage) und im Versandformular
 * hochgeladene für eine einzelne E-Mail. Was hinausging, hält inhalt.ts fest.
 */

/** Anhänge je Vorlage und Dateien je E-Mail */
export const MAX_VERSANDDATEIEN = 10;
/** So lange bleibt eine Datei liegen, die zu keiner geplanten E-Mail gehört: Das Formular kann noch offen sein */
const EINMALIG_TAGE = 7;

/** `templateId` leer: geht mit jeder E-Mail der Art mit */
export interface Vorlagenbezug {
  kind: MailTemplateKind;
  language: MailLanguage;
  templateId: string | null;
}

const zeile = { id: t.id, kind: t.kind, language: t.language, templateId: t.templateId, filename: t.filename, size: t.size };
const derVorlage = ({ kind, language, templateId }: Vorlagenbezug) =>
  and(eq(t.kind, kind), eq(t.language, language), templateId === null ? isNull(t.templateId) : eq(t.templateId, templateId));

/** Alle Anhänge der Vorlagen, für die Einstellungen */
export const vorlagenDateien = () =>
  db
    .select({ ...zeile, kind: sql<MailTemplateKind>`${t.kind}`, language: sql<MailLanguage>`${t.language}` })
    .from(t)
    .where(isNotNull(t.kind))
    .orderBy(asc(t.createdAt), asc(t.id));

export type Vorlagendatei = Awaited<ReturnType<typeof vorlagenDateien>>[number];

/** Was zu einer E-Mail dieser Art gehören kann: die der Art und die ihrer allgemeinen, samt denen benannter Vorlagen */
export async function dateienFuerArt(kind: MailTemplateKind, language: MailLanguage) {
  const { general, languages } = MAIL_TEMPLATE_KINDS[kind];
  const sprache = (languages as readonly MailLanguage[]).includes(language) ? language : "de";
  const arten = general ? [kind, general] : [kind];
  return (await vorlagenDateien()).filter((d) => arten.includes(d.kind) && d.language === sprache);
}

/** `bezug` leer: nur für eine E-Mail. Dieselbe Datei ein zweites Mal an derselben Vorlage liefert den vorhandenen Eintrag */
export async function addMailFile(
  actor: string,
  file: HochgeladeneDatei,
  bezug: Vorlagenbezug | null,
): Promise<{ id: string; filename: string; size: number }> {
  const geprueft = pdfOderBildPruefen(file, { art: "Anhang", typen: ["pdf", "jpeg", "png"], fehler: (meldung) => new MailError(meldung) });
  if (!bezug) await einmaligeAufraeumen(actor);
  return withActor(actor, async (tx) => {
    // Gleichzeitiges Hinzufügen nacheinander, sonst überschreiten zwei zusammen die Höchstzahl
    if (bezug) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('openbuch-mail-dateien', 0))`);
    const stored = await gepruefteDateiAblegen(tx, file, geprueft);
    if (bezug) {
      const vorhanden = await tx.select({ id: t.id, filename: t.filename, size: t.size, sha256: t.sha256 }).from(t).where(derVorlage(bezug));
      const gleich = vorhanden.find((d) => d.sha256 === stored.sha256);
      if (gleich) return { id: gleich.id, filename: gleich.filename, size: gleich.size };
      if (vorhanden.length >= MAX_VERSANDDATEIEN) throw new MailError(`Höchstens ${MAX_VERSANDDATEIEN} Anhänge je Vorlage.`);
    }
    const [neu] = await tx
      .insert(t)
      .values({ ...bezug, ...stored, createdBy: actor })
      .returning({ id: t.id, filename: t.filename, size: t.size });
    return neu!;
  });
}

/** Ein geplanter Versand nennt die Datei; sie muss bis dahin da sein */
const geplant = sql`exists (select 1 from ${scheduledMailZusatz} s where s.openbuch_files @> jsonb_build_array(jsonb_build_object('id', ${t.id}::text)))`;

/** Nimmt Anhänge von ihren Vorlagen. Was ein geplanter Versand noch braucht, bleibt als Datei nur für ihn und wird später aufgeräumt */
async function vonVorlagen(tx: Tx, welche: SQL | undefined): Promise<string[]> {
  await tx.update(t).set({ kind: null, language: null, templateId: null }).where(and(welche, geplant));
  const weg = await tx.delete(t).where(welche).returning({ sha256: t.sha256 });
  return unusedFiles(
    tx,
    weg.map((d) => d.sha256),
  );
}

/** Nimmt einen Anhang von seiner Vorlage; gesendete und geplante E-Mails behalten ihn */
export async function removeVorlagenDatei(actor: string, id: string): Promise<void> {
  await removeFiles(await withActor(actor, (tx) => vonVorlagen(tx, and(eq(t.id, id), isNotNull(t.kind)))));
}

/** Anhänge gelöschter benannter Vorlagen, ohne `benannte` die aller Vorlagen; danach removeFiles mit dem Ergebnis */
export async function dateienOhneVorlage(tx: Tx, benannte: readonly { id: string }[] | null): Promise<string[]> {
  const ids = (benannte ?? []).map((v) => v.id);
  return vonVorlagen(tx, benannte === null ? isNotNull(t.kind) : and(isNotNull(t.templateId), ids.length > 0 ? notInArray(t.templateId, ids) : undefined));
}

/** Hochgeladenes, das nie hinausging: Nach einem Versand hält die gesendete E-Mail ihre Dateien selbst */
async function einmaligeAufraeumen(actor: string): Promise<void> {
  const alt = and(isNull(t.kind), lt(t.createdAt, sql`now() - make_interval(days => ${EINMALIG_TAGE})`), sql`not ${geplant}`);
  if ((await db.$count(t, alt)) === 0) return;
  const unbenutzt = await withActor(actor, async (tx) => {
    const weg = await tx.delete(t).where(alt).returning({ sha256: t.sha256 });
    return unusedFiles(
      tx,
      weg.map((d) => d.sha256),
    );
  });
  await removeFiles(unbenutzt);
}

/** Die gewählten Dateien in der gewählten Reihenfolge; wirft, wenn es eine nicht mehr gibt */
export async function ladeMailDateien(ids: readonly string[]) {
  if (ids.length === 0) return [];
  const zeilen = await db
    .select({ id: t.id, filename: t.filename, mimeType: t.mimeType, sha256: t.sha256, size: t.size })
    .from(t)
    .where(inArray(t.id, [...ids]));
  return ids.map((id) => {
    const datei = zeilen.find((d) => d.id === id);
    if (!datei) throw new MailError("Eine gewählte Datei gibt es nicht mehr. Lade die Seite neu und wähle sie noch einmal aus.");
    return datei;
  });
}

/** Zum Ansehen und Herunterladen */
export async function loadMailFile(id: string) {
  const [datei] = await db.select({ filename: t.filename, mimeType: t.mimeType, sha256: t.sha256 }).from(t).where(eq(t.id, id));
  return datei ? { filename: datei.filename, mimeType: datei.mimeType, bytes: await loadFile(datei.sha256) } : null;
}
