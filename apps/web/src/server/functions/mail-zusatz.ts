import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { pdfOderBildPruefen } from "../datei-pruefen.ts";
import { UserError } from "../errors.ts";
import { verkaufMiddleware } from "../middleware.ts";
import { MailError, type VersandDatei } from "../modules/mail/index.ts";
import { geplanteUnterlagenZu, mitUnterlagen, planeMitUnterlagen, unterlagenFuerMail } from "../modules/rechnungen/index.ts";
import { hatRecht, verlangeRecht } from "../rechte/konto.ts";
import { fertigerUpload, uploadsEntfernen } from "../teil-upload.ts";
import { planDocumentMail, sendDocumentMail } from "./invoice-mail.ts";

/*
 * Versand wie in invoice-mail.ts, dazu Unterlagen des Kontakts und Dateien nur für diese E-Mail. Unterlagen sieht, wer
 * Kontakte sieht; „vertrieb“ verschickt nur das Dokument selbst.
 */

const ids = z.array(z.uuid()).max(20);
const ziel = z.object({ kind: z.enum(["rechnung", "mahnung", "angebot", "nachfassen", "uebersicht", "ratenzahlung"]), id: z.uuid() });

export const holeMailUnterlagen = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(ziel)
  .handler(async ({ data, context: { user } }) => ({
    darf: hatRecht(user, "verkauf"),
    ...(hatRecht(user, "kontakte", "lesen")
      ? { unterlagen: await unterlagenFuerMail(data), geplant: await geplanteUnterlagenZu(data) }
      : { unterlagen: [], geplant: [] }),
  }));

/** `user` verschickt die Dateien nur mit dem Recht darauf */
const pruefeRecht = (user: Parameters<typeof hatRecht>[0], unterlagen: readonly string[], dateien: readonly string[] = []) => {
  if (unterlagen.length > 0) verlangeRecht(user, "kontakte", "lesen");
  if (dateien.length > 0) verlangeRecht(user, "verkauf");
};

/**
 * Was mitgeht: die Wahl aus dem Formular. Hat es die Unterlagen nicht geladen (null) oder sieht `user` sie nicht, bleibt, was
 * schon geplant ist, statt unbemerkt wegzufallen.
 */
const bleibende = async (user: Parameters<typeof hatRecht>[0], dokument: z.infer<typeof ziel>, unterlagen: readonly string[] | null) =>
  unterlagen && hatRecht(user, "kontakte", "lesen") ? unterlagen : geplanteUnterlagenZu(dokument);

async function einmaligeDateien(userId: string, uploads: readonly string[]): Promise<VersandDatei[]> {
  const dateien: VersandDatei[] = [];
  for (const id of uploads) {
    const datei = await fertigerUpload(userId, id);
    const bytes = new Uint8Array(await datei.arrayBuffer());
    const { filename, mimeType } = pdfOderBildPruefen(
      { bytes, filename: datei.name },
      { art: "Anhang", typen: ["pdf", "jpeg", "png"], fehler: (meldung) => new MailError(meldung) },
    );
    dateien.push({ filename, content: Buffer.from(bytes), contentType: mimeType, herkunft: "einmalig" });
  }
  return dateien;
}

/** Fehler der Funktion dahinter sind schon für den Browser übersetzt; ohne das hier würde aus jedem „Interner Fehler“ */
async function weiter<T>(aufruf: Promise<T>): Promise<T> {
  try {
    return await aufruf;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new UserError(error.message, { felder: (error as { felder?: string[] }).felder ?? [], cause: error });
  }
}

/** `versand` prüft sendDocumentMail; `dateien` sind Uploads aus /api/hochladen, die nach dem Senden wieder verschwinden */
export const sendeMitDateien = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(
    z.object({
      unterlagen: ids.nullable(),
      dateien: ids,
      versand: z.custom<Parameters<typeof sendDocumentMail>[0]["data"]>((wert) => ziel.safeParse(wert).success),
    }),
  )
  .handler(async ({ data: { unterlagen, dateien, versand }, context: { user } }) => {
    pruefeRecht(user, unterlagen ?? [], dateien);
    const dokument = ziel.parse(versand);
    const ergebnis = await mitUnterlagen(dokument, await bleibende(user, dokument, unterlagen), await einmaligeDateien(user.id, dateien), () =>
      weiter(sendDocumentMail({ data: versand })),
    );
    if (ergebnis.ok) await uploadsEntfernen(dateien);
    return ergebnis;
  });

export const planeMitDateien = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(
    z.object({ unterlagen: ids.nullable(), versand: z.custom<Parameters<typeof planDocumentMail>[0]["data"]>((wert) => ziel.safeParse(wert).success) }),
  )
  .handler(async ({ data: { unterlagen, versand }, context: { user } }) => {
    pruefeRecht(user, unterlagen ?? []);
    const dokument = ziel.parse(versand);
    await planeMitUnterlagen(dokument, await bleibende(user, dokument, unterlagen), () => weiter(planDocumentMail({ data: versand })));
  });
