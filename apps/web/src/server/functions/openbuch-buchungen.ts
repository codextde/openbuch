import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { buchungDateien, buchungDateienAnhaengen, buchungDateienAnhaengenIn, createManualEntry, manualEntrySchema } from "../modules/buchhaltung/index.ts";
import { type FormDatei, formDateien } from "../teil-upload.ts";
import { today } from "../today.ts";

export const getBuchungDateien = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => buchungDateien(data));

/** Formular und seine Dateien im Feld `files` */
function mitDateien(data: unknown): { form: FormData; files: FormDatei[] } {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const files = formDateien(data, "files").filter((file) => file.size > 0);
  if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
  if (files.length > 20) throw new UserError("Höchstens 20 Dateien auf einmal.");
  const zuGross = files.find((file) => file.size > MAX_DOCUMENT_SIZE);
  if (zuGross) throw new UserError(`${zuGross.name}: größer als 20 MB.`);
  return { form: data, files };
}

const gelesen = (files: FormDatei[]) => Promise.all(files.map(async (file) => ({ bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name })));

export const uploadBuchungDateien = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const { form, files } = mitDateien(data);
    return { entryId: z.uuid().parse(form.get("entryId")), files };
  })
  .handler(async ({ data: { entryId, files }, context }) => {
    await buchungDateienAnhaengen(context.user.id, entryId, await gelesen(files));
    return buchungDateien(entryId);
  });

/** Buchung von Hand mit Dateien: beides zusammen oder nichts */
export const bucheMitDateien = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const { form, files } = mitDateien(data);
    return { buchung: manualEntrySchema.parse(JSON.parse(z.string().max(100_000).parse(form.get("buchung")))), files };
  })
  .handler(async ({ data: { buchung, files }, context }) => {
    const neue = await gelesen(files);
    await createManualEntry(context.user.id, buchung, today(), (tx, entryId) => buchungDateienAnhaengenIn(tx, entryId, neue));
  });
