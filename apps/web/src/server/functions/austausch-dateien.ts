import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { DATEIEN_JE_UPLOAD } from "../../openbuch/austausch/begriffe.ts";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import {
  aendereDatei,
  AustauschDateiFehler,
  dateiAngabenSchema,
  dateiEinwand,
  ladeDateien,
  legeDateiAb,
  loescheDatei,
  nimmDateiHeraus,
  oeffneDatei,
} from "../modules/austausch/index.ts";
import { uploadDocument } from "../modules/belege/index.ts";
import { hatRecht, verlangeRecht } from "../rechte/konto.ts";
import { formDateien } from "../teil-upload.ts";
import { person } from "./austausch-person.ts";
import { inBackground } from "./hintergrund.ts";

/** Dateiaustausch mit der Steuerberatung; die Datei selbst liefert /api/austausch/$id */
export const getExchangeFiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({ dateien: await ladeDateien(), belege: hatRecht(context.user, "belege") }));

export const uploadExchangeFilesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const dateien = formDateien(data, "files");
    if (dateien.length === 0) throw new UserError("Keine Datei ausgewählt.");
    if (dateien.length > DATEIEN_JE_UPLOAD) throw new UserError(`Höchstens ${DATEIEN_JE_UPLOAD} Dateien auf einmal.`);
    return { dateien, angaben: dateiAngabenSchema.parse({ ordner: data.get("ordner") ?? "", notiz: data.get("notiz") ?? "" }) };
  })
  .handler(async ({ data: { dateien, angaben }, context }) => {
    const ergebnisse: { filename: string; schonDa?: boolean; fehler?: string }[] = [];
    for (const datei of dateien) {
      // Vor dem Einlesen prüfen; die anderen Dateien laufen trotzdem durch
      const einwand = dateiEinwand({ filename: datei.name, size: datei.size });
      if (einwand) {
        ergebnisse.push({ filename: datei.name, fehler: einwand });
        continue;
      }
      try {
        const bytes = new Uint8Array(await datei.arrayBuffer());
        const { schonDa } = await legeDateiAb(person(context.user), { bytes, filename: datei.name }, angaben);
        ergebnisse.push({ filename: datei.name, schonDa });
      } catch (error) {
        if (!(error instanceof AustauschDateiFehler)) throw error;
        ergebnisse.push({ filename: datei.name, fehler: error.message });
      }
    }
    return ergebnisse;
  });

export const saveExchangeFileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), angaben: dateiAngabenSchema }))
  .handler(async ({ data, context }) => {
    await aendereDatei(person(context.user), data.id, data.angaben);
    return { ok: true };
  });

export const deleteExchangeFileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await loescheDatei(person(context.user), data);
    return { ok: true };
  });

/** Ein Beleg, der versehentlich hier liegt: erst als Beleg ablegen, dann aus dem Austausch nehmen */
export const moveToDocumentsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    verlangeRecht(context.user, "belege");
    const wer = person(context.user);
    const datei = await oeffneDatei(wer, data);
    if (!datei) throw new UserError("Diese Datei gibt es nicht mehr.");
    const { id } = await uploadDocument(context.user.id, datei, { background: inBackground });
    await nimmDateiHeraus(wer, data);
    return { id };
  });
