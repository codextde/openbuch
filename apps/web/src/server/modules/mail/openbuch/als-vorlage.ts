import { MAIL_LANGUAGES, MAIL_TEMPLATE_KINDS, type MailLanguage, type MailNamedTemplate, type MailTemplateKind, mailTemplateKey } from "@haben/core";
import { z } from "zod";
import { MailError } from "../errors.ts";
import type { MailTemplatesInput } from "../vorlagen-schema.ts";

/* „Als Vorlage übernehmen“ aus dem Versandformular: ein Text als neue, vorhandene oder Standardvorlage seiner Art und Sprache */

export const alsVorlageSchema = z.object({
  kind: z.enum(Object.keys(MAIL_TEMPLATE_KINDS) as [MailTemplateKind, ...MailTemplateKind[]]),
  language: z.enum(Object.keys(MAIL_LANGUAGES) as [MailLanguage, ...MailLanguage[]]),
  subject: z.string().trim().min(1, "Betreff fehlt").max(300, "Betreff: höchstens 300 Zeichen"),
  body: z.string().trim().min(1, "Text fehlt").max(5000, "Text: höchstens 5000 Zeichen"),
  ziel: z.discriminatedUnion("art", [
    z.object({ art: z.literal("standard") }),
    z.object({ art: z.literal("neu"), name: z.string().trim().min(1, "Gib der Vorlage einen Namen.") }),
    z.object({ art: z.literal("vorhanden"), id: z.string().min(1) }),
  ]),
});
export type AlsVorlage = z.input<typeof alsVorlageSchema>;

type Gespeichert = Pick<MailTemplatesInput, "templates" | "namedTemplates">;

/** Die Vorlagen mit dem übernommenen Text; Namen und Höchstzahl prüft danach mailTemplatesSchema */
export function mitVorlage(gespeichert: Gespeichert, { kind, language, subject, body, ziel }: z.output<typeof alsVorlageSchema>): Gespeichert {
  const { templates, namedTemplates } = gespeichert;
  if (ziel.art === "standard") return { namedTemplates, templates: { ...templates, [mailTemplateKey(kind, language)]: { subject, body } } };
  if (ziel.art === "neu") {
    const neu: MailNamedTemplate = { id: crypto.randomUUID(), name: ziel.name, kind, language, subject, body };
    return { templates, namedTemplates: [...namedTemplates, neu] };
  }
  if (!namedTemplates.some((t) => t.id === ziel.id)) throw new MailError("Diese Vorlage gibt es nicht mehr. Lade die Seite neu.");
  return { templates, namedTemplates: namedTemplates.map((t) => (t.id === ziel.id ? { ...t, subject, body } : t)) };
}
