import { BELEGKATEGORIEN } from "@haben/core";
import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import {
  belegeSammeln,
  belegeZusammenlegen,
  DocumentError,
  getDocument,
  MAX_DOCUMENT_SIZE,
  seitenHindernis,
  seitenSpeichern,
  seitenSpeichernSchema,
  seitenVorlage,
  weitereDateiAlsBeleg,
  weitereDateiEntfernen,
  weitereDateienAnhaengen,
} from "../modules/belege/index.ts";
import { formDateien } from "../teil-upload.ts";
import { inBackground } from "./hintergrund.ts";
import { detailId } from "./schemas.ts";

/* Mehrere Dateien an einem Beleg, seine Seiten und Aktionen für mehrere markierte Belege */

export const uploadWeitereDateien = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const files = formDateien(data, "files");
    if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
    if (files.length > 30) throw new UserError("Höchstens 30 Dateien auf einmal.");
    return { id: z.uuid().parse(data.get("id")), files };
  })
  .handler(async ({ data: { id, files }, context }) => {
    const zuGross = files.find((file) => file.size > MAX_DOCUMENT_SIZE);
    if (zuGross) throw new DocumentError(`${zuGross.name}: größer als 20 MB.`);
    const gelesen = await Promise.all(files.map(async (file) => ({ bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name })));
    await weitereDateienAnhaengen(context.user.id, id, gelesen);
  });

export const removeWeitereDatei = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => weitereDateiEntfernen(context.user.id, data));

/** Macht aus einer weiteren Datei einen eigenen Beleg und liefert dessen ID */
export const weitereDateiAlsBelegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => weitereDateiAlsBeleg(context.user.id, data, { background: inBackground }));

export const getSeitenVorlage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const beleg = await getDocument(data);
    if (!beleg) throw notFound();
    const hindernis = seitenHindernis(beleg.document);
    return { hindernis, vorlage: hindernis ? null : await seitenVorlage(context.user.id, data) };
  });

export const speichereSeiten = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(seitenSpeichernSchema)
  .handler(({ data, context }) => seitenSpeichern(context.user.id, data, { background: inBackground }));

const markierte = z.array(z.uuid()).min(1).max(500);

export const legeBelegeZusammen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ zielId: z.uuid(), ids: markierte }))
  .handler(({ data, context }) => belegeZusammenlegen(context.user.id, data.zielId, data.ids));

export const sammelaktion = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      ids: markierte,
      auftrag: z.discriminatedUnion("aktion", [
        z.object({ aktion: z.literal("loeschen") }),
        z.object({ aktion: z.literal("ablegen"), grund: z.string().trim().max(200) }),
        z.object({ aktion: z.literal("kategorie"), category: z.enum(BELEGKATEGORIEN) }),
        z.object({ aktion: z.enum(["archivieren", "zurueckholen"]) }),
      ]),
    }),
  )
  .handler(({ data, context }) => belegeSammeln(context.user.id, data.ids, data.auftrag));
