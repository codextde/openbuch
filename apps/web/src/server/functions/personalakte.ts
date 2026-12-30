import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { akteFilter } from "../../lib/personalakte.ts";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import { lohnEinrichtung } from "../modules/lohn/index.ts";
import {
  VORLAGEN,
  ablegenSchema,
  aendernSchema,
  akteUebersicht,
  dokumentAblegen,
  dokumentAendern,
  endgueltigLoeschen,
  fehltBewusst,
  inPapierkorb,
  loeschenSchema,
  vermerkEntfernen,
  vermerkSchema,
  wiederherstellen,
} from "../modules/personalakte/index.ts";
import { today } from "../today.ts";

const eine = z.object({ id: z.uuid() });

export const getPersonalakte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(akteFilter)
  .handler(({ data }) => akteUebersicht(data, today()));

/** Stand der Nummern und Zugänge für die Seite „Lohn einrichten“, dazu die Vorlagen */
export const getLohnEinrichtung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ stand: await lohnEinrichtung(), vorlagen: VORLAGEN }));

/** Eine Datei je Aufruf; die Seite schickt mehrere nacheinander, damit eine kaputte die anderen nicht aufhält */
export const dokumentAblegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
    if (file.size > MAX_DOCUMENT_SIZE) throw new UserError(`${file.name}: größer als 20 MB.`);
    const { file: _, ...input } = Object.fromEntries(data);
    return { file, input: ablegenSchema.parse(input) };
  })
  .handler(async ({ data: { file, input }, context }) => ({
    id: await dokumentAblegen(context.user.id, input, { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name }),
  }));

export const dokumentAendernFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(aendernSchema)
  .handler(async ({ data, context }) => {
    await dokumentAendern(context.user.id, data);
    return { ok: true };
  });

export const inPapierkorbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: z.array(z.uuid()).min(1).max(500) }))
  .handler(async ({ data, context }) => {
    await inPapierkorb(context.user.id, data.ids);
    return { ok: true };
  });

export const wiederherstellenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eine)
  .handler(async ({ data, context }) => {
    await wiederherstellen(context.user.id, data.id);
    return { ok: true };
  });

export const endgueltigLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(loeschenSchema)
  .handler(async ({ data, context }) => {
    await endgueltigLoeschen(context.user.id, data, today());
    return { ok: true };
  });

export const fehltBewusstFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vermerkSchema)
  .handler(async ({ data, context }) => {
    await fehltBewusst(context.user.id, data);
    return { ok: true };
  });

export const vermerkEntfernenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eine)
  .handler(async ({ data, context }) => {
    await vermerkEntfernen(context.user.id, data.id);
    return { ok: true };
  });
