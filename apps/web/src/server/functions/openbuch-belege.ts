import { inBasisPoints } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { notFound } from "@tanstack/react-router";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import {
  amtlichPruefen,
  anforderungEntwurf,
  anforderungSchema,
  DocumentError,
  eRechnungAmBeleg,
  ersatzAngaben,
  ersetzeBeleg,
  getDocument,
  korrekturAnfordern,
  korrekturdatei,
  MAX_DOCUMENT_SIZE,
  ohneVorsteuer,
  skontoSpeichern,
} from "../modules/belege/index.ts";

/** Ansicht und Prüfung einer E-Rechnung, für die Vorschau in Belegliste und Bank */
export const getERechnung = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.uuid())
  .handler(async ({ data }) => {
    const beleg = await getDocument(data);
    if (!beleg) throw notFound();
    return eRechnungAmBeleg(beleg.document);
  });

/** Die amtlichen Regeln zu einer E-Rechnung, die sie noch nicht durchlaufen hat; zurück kommt der neue Stand */
export const pruefeAmtlichFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await amtlichPruefen(data);
    const beleg = await getDocument(data);
    return beleg && eRechnungAmBeleg(beleg.document);
  });

export const getKorrekturEntwurf = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => anforderungEntwurf(data, context.user.name));

export const sendKorrekturAnfordern = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), mail: anforderungSchema }))
  .handler(({ data, context }) => korrekturAnfordern(context.user.id, data.id, data.mail));

/** Legt die korrigierte Datei zu einem Beleg an; ersetzt wird er erst mit `ersetzeBelegFn` */
export const uploadKorrektur = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
    return { id: z.uuid().parse(data.get("id")), file };
  })
  .handler(async ({ data, context }) => {
    if (data.file.size > MAX_DOCUMENT_SIZE) throw new DocumentError(`${data.file.name}: größer als 20 MB.`);
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    return ersatzAngaben(data.id, await korrekturdatei(context.user.id, data.id, { bytes, filename: data.file.name }));
  });

export const getErsatzAngaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ altId: z.uuid(), neuId: z.uuid() }))
  .handler(({ data }) => ersatzAngaben(data.altId, data.neuId));

export const ersetzeBelegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ altId: z.uuid(), neuId: z.uuid(), buchen: z.boolean(), allocationIds: z.array(z.uuid()).max(500) }))
  .handler(({ data: { altId, neuId, ...wahl }, context }) => ersetzeBeleg(context.user.id, altId, neuId, wahl));

export const setOhneVorsteuer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), ohne: z.boolean() }))
  .handler(({ data, context }) => ohneVorsteuer(context.user.id, data.id, data.ohne));

const skontoSchema = z.object({
  satz: inBasisPoints(z.int().min(1, "Skonto mindestens 0,01 %").max(9_999, "Skonto unter 100 %")),
  bis: z.iso.date("Trag den letzten Tag der Skontofrist ein."),
});

/** Auch am gebuchten Beleg: Das Skonto ändert keine Buchung, erst die gekürzte Zahlung */
export const saveSkonto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), skonto: skontoSchema.nullable() }))
  .handler(({ data, context }) => skontoSpeichern(context.user.id, data.id, data.skonto));
