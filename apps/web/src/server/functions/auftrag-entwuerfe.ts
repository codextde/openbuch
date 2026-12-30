import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { auftragEntwuerfe, auftragEntwurf, auftragVerwerfen } from "../modules/api/index.ts";

/** Vom KI-Assistenten vorbereitete Auftragsbestätigungen, die noch niemand festgeschrieben oder verworfen hat */
export const getAuftragEntwuerfe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => auftragEntwuerfe());

/** Einer davon für das Formular; null, wenn er erledigt ist */
export const getAuftragEntwurf = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => auftragEntwurf(data));

export const auftragVerwerfenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await auftragVerwerfen(context.user.id, data);
    return { ok: true };
  });
