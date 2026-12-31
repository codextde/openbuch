import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  cloud,
  cloudArtSchema,
  cloudClientSchema,
  kontoTrennen,
  ordnerAbrufen,
  ordnerEntfernen,
  ordnerSchema,
  ordnerSpeichern,
  ordnerUebersicht,
  starteCloud,
} from "../modules/belegordner/index.ts";

/** Belegordner unter Einstellungen › Belegordner: Ordner auf dem Server, WebDAV, OneDrive, Google Drive und Dropbox */

const idSchema = z.object({ id: z.uuid() });

export const getBelegordner = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => ordnerUebersicht());

export const saveBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ordnerSchema)
  .handler(({ data, context }) => ordnerSpeichern(context.user.id, data));

export const removeBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    await ordnerEntfernen(context.user.id, data.id);
    return { ok: true };
  });

export const fetchBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(({ data }) => ordnerAbrufen(data.id));

/** Anmeldung bei OneDrive, Google Drive oder Dropbox; die Rückleitung liegt in routes/api/belegordner/callback.ts */
export const connectBelegcloud = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(cloudClientSchema)
  .handler(({ data, context }) => starteCloud(context.user.id, data));

export const disconnectBelegcloud = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ art: cloudArtSchema }))
  .handler(({ data, context }) => kontoTrennen(context.user.id, data.art));

/** Unterordner zum Auswählen; ohne `eltern` ganz oben */
export const listCloudordner = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ art: cloudArtSchema, eltern: z.string().min(1).max(1000).nullable() }))
  .handler(({ data }) => cloud(data.art).ordner(data.eltern));
