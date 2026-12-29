import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { pdfOderBildPruefen } from "../datei-pruefen.ts";
import { verkaufMiddleware } from "../middleware.ts";
import { MailError, type VersandDatei } from "../modules/mail/index.ts";
import { geplanteUnterlagenZu, mitUnterlagen, planeMitUnterlagen, unterlagenFuerMail } from "../modules/rechnungen/index.ts";
import { darf } from "../../lib/rollen.ts";
import { fertigerUpload, uploadsEntfernen } from "../teil-upload.ts";
import { planDocumentMail, sendDocumentMail } from "./invoice-mail.ts";

/* Versand wie in invoice-mail.ts, dazu Unterlagen des Kontakts und Dateien nur für diese E-Mail. Unterlagen sieht nur der Inhaber. */

const ids = z.array(z.uuid()).max(20);
const ziel = z.object({ kind: z.enum(["rechnung", "mahnung", "angebot", "nachfassen", "uebersicht", "ratenzahlung"]), id: z.uuid() });

export const holeMailUnterlagen = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(ziel)
  .handler(async ({ data, context }) =>
    darf(context.user.role, "inhaber")
      ? { darf: true, unterlagen: await unterlagenFuerMail(data), geplant: await geplanteUnterlagenZu(data) }
      : { darf: false, unterlagen: [], geplant: [] },
  );

const nurInhaber = (role: string, dateien: readonly string[]) => {
  if (dateien.length > 0 && !darf(role, "inhaber")) throw new MailError("Unterlagen und eigene Dateien versendet der Inhaber.");
};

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

/** `versand` prüft sendDocumentMail; `dateien` sind Uploads aus /api/hochladen, die nach dem Senden wieder verschwinden */
export const sendeMitDateien = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(
    z.object({ unterlagen: ids, dateien: ids, versand: z.custom<Parameters<typeof sendDocumentMail>[0]["data"]>((wert) => ziel.safeParse(wert).success) }),
  )
  .handler(async ({ data: { unterlagen, dateien, versand }, context: { user } }) => {
    nurInhaber(user.role, [...unterlagen, ...dateien]);
    const ergebnis = await mitUnterlagen(ziel.parse(versand), unterlagen, await einmaligeDateien(user.id, dateien), () => sendDocumentMail({ data: versand }));
    if (ergebnis.ok) await uploadsEntfernen(dateien);
    return ergebnis;
  });

export const planeMitDateien = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.object({ unterlagen: ids, versand: z.custom<Parameters<typeof planDocumentMail>[0]["data"]>((wert) => ziel.safeParse(wert).success) }))
  .handler(async ({ data: { unterlagen, versand }, context: { user } }) => {
    nurInhaber(user.role, unterlagen);
    await planeMitUnterlagen(ziel.parse(versand), unterlagen, () => planDocumentMail({ data: versand }));
  });
