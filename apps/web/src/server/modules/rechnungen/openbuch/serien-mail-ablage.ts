import { mailTemplateChoices, serienmailFehler } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { db, schema, type Tx } from "../../../db/index.ts";
import { recurringMail, type Serienmail } from "../../../db/openbuch/mail.ts";
import { loadMailSettings } from "../../mail/index.ts";
import { RecurringError } from "../recurring-error.ts";
import { serienmailSchema } from "./serien-mail-schema.ts";

/* Text der E-Mail an der Vorlage einer wiederkehrenden Rechnung speichern und lesen; versendet wird in serien-mail.ts */

export async function serienmails(ids: readonly string[]): Promise<Map<string, Serienmail>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(recurringMail).where(inArray(recurringMail.id, ids));
  return new Map(rows.flatMap(({ id, mail }) => (mail ? [[id, mail]] : [])));
}

/** Zur Wahl an der wiederkehrenden Rechnung: benannte Vorlagen für Rechnungen und der Text der Standardvorlage als Anfang eines eigenen */
export async function serienmailVorlagen() {
  const { templates, namedTemplates = [] } = (await loadMailSettings()) ?? {};
  const standard = (language: "de" | "en") => {
    const { subject, body } = mailTemplateChoices(templates, [], "rechnung", language)[0]!;
    return { subject, body };
  };
  return {
    benannte: namedTemplates.filter((t) => t.kind === "rechnung").map(({ id, name, language }) => ({ id, name, language })),
    standard: { de: standard("de"), en: standard("en") },
  };
}

async function vorlageVorhanden(tx: Tx, contactId: string, templateId: string) {
  const [kunde] = await tx.select({ language: schema.contacts.language }).from(schema.contacts).where(eq(schema.contacts.id, contactId));
  return (await serienmailVorlagen()).benannte.some((t) => t.id === templateId && t.language === kunde?.language);
}

/** `mail` undefined lässt den gespeicherten Text stehen, null ist die Standardvorlage */
export async function speichereSerienmail(
  tx: Tx,
  vorlage: { id: string; contactId: string; sendByMail: boolean },
  mail: z.input<typeof serienmailSchema> | null | undefined,
) {
  if (mail === undefined) return;
  const neu = mail && serienmailSchema.parse(mail);
  if (neu?.art === "text") {
    const fehler = Object.entries(serienmailFehler(neu)).find(([, text]) => text !== null);
    if (fehler) throw new RecurringError(fehler[1]!, { felder: [fehler[0]] });
  }
  if (neu?.art === "vorlage" && vorlage.sendByMail && !(await vorlageVorhanden(tx, vorlage.contactId, neu.id)))
    throw new RecurringError("Die gewählte E-Mail-Vorlage gibt es in der Sprache des Kunden nicht. Wähle eine andere.", { felder: ["mailVorlage"] });
  await tx.update(recurringMail).set({ mail: neu }).where(eq(recurringMail.id, vorlage.id));
}

export const serienmailVon = async (id: string) => (await serienmails([id])).get(id) ?? null;
