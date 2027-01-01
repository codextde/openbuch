import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware, verkaufMiddleware } from "../middleware.ts";
import { hatRecht } from "../rechte/konto.ts";
import { nurAngebot } from "../rechte/versand.ts";
import {
  addMailFile,
  alsVorlageSchema,
  gesendeteMail,
  loescheAbgelaufeneMails,
  MAX_VERSANDDATEIEN,
  removeVorlagenDatei,
  vorlagenDateien,
  vorlageUebernehmen,
} from "../modules/mail/index.ts";
import { mailVorschau, mailVorschauSchema, versandDateienFuer } from "../modules/rechnungen/index.ts";
import { listContactChoices } from "../modules/stammdaten/index.ts";
import { formDateien } from "../teil-upload.ts";

/* Vorlagen und Dateien beim Versand per E-Mail und die gesendeten E-Mails selbst */

const versandziel = z.object({
  kind: z.enum([
    "rechnung",
    "mahnung",
    "ruecknahme",
    "angebot",
    "nachfassen",
    "uebersicht",
    "ratenzahlung",
    "auftragsbestaetigung",
    "abrufbestaetigung",
    "lieferschein",
    "rechnungsentwurf",
    "angebotsentwurf",
  ]),
  id: z.uuid(),
});

/** Was das Versandformular an Dateien anbietet */
export const getVersandDateien = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(versandziel)
  .handler(({ data, context }) => {
    nurAngebot(context.user, data.kind);
    return versandDateienFuer(data.kind, data.id, hatRecht(context.user, "kontakte", "lesen"));
  });

const bezugSchema = alsVorlageSchema.pick({ kind: true, language: true }).extend({ templateId: z.string().min(1).max(40).nullable() });

/** Lädt Dateien hoch, jede mit eigenem Ergebnis: mit `kind` und `language` als Anhang dieser Vorlage, sonst für eine einzelne E-Mail */
export const uploadMailDateien = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const files = formDateien(data, "files");
    if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
    if (files.length > MAX_VERSANDDATEIEN) throw new UserError(`Höchstens ${MAX_VERSANDDATEIEN} Dateien auf einmal.`);
    const angaben = { kind: data.get("kind"), language: data.get("language"), templateId: data.get("templateId") || null };
    const bezug = data.has("kind") ? bezugSchema.safeParse(angaben) : null;
    if (bezug && !bezug.success) throw new UserError("Unbekannte Vorlage.");
    return { files, bezug: bezug?.data ?? null };
  })
  .handler(async ({ data: { files, bezug }, context }) => {
    if (bezug && (context.user.konto ?? context.user.role) !== "inhaber") throw new UserError("Anhänge an Vorlagen ändert der Inhaber.");
    const ergebnisse: { filename: string; id?: string; size?: number; error?: string }[] = [];
    for (const file of files) {
      try {
        const datei = { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name };
        ergebnisse.push(await addMailFile(context.user.id, datei, bezug));
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        ergebnisse.push({ filename: file.name, error: error.message });
      }
    }
    return ergebnisse;
  });

/** Karte „E-Mail-Vorlagen“: Anhänge aller Vorlagen und die Kunden für die Vorschau */
export const getVorlagenDateien = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [dateien, kunden] = await Promise.all([vorlagenDateien(), listContactChoices("kunde")]);
    return { dateien, kunden };
  });

export const removeVorlagenDateiFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(({ data, context }) => removeVorlagenDatei(context.user.id, data.id));

/** „Als Vorlage übernehmen“ im Versandformular */
export const saveAlsVorlage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(alsVorlageSchema)
  .handler(({ data, context }) => vorlageUebernehmen(context.user.id, data));

export const getMailVorschau = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailVorschauSchema)
  .handler(({ data, context }) => mailVorschau(data, context.user.name));

/** Kopien gesendeter E-Mails nach ihrer Aufbewahrungsfrist; `bis` ist das Jahr, das die Karte gezeigt hat */
export const deleteAbgelaufeneMails = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bis: z.int().min(2000).max(2200) }))
  .handler(({ data, context }) => loescheAbgelaufeneMails(context.user.id, data.bis));

/** Text und Anhänge einer gesendeten E-Mail; „vertrieb“ sieht nur die zu Angeboten, Unterlagen am Kontakt nur, wer Kontakte sehen darf */
export const getGesendeteMail = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    const mail = await gesendeteMail(data.id);
    if (!mail || (context.user.role === "vertrieb" && !mail.angebot)) throw notFound();
    const dateien = mail.dateien.filter((d) => d.herkunft !== "unterlage" || hatRecht(context.user, "kontakte", "lesen"));
    return { ...mail, dateien, verborgen: mail.dateien.length - dateien.length };
  });
