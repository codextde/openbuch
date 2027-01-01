import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import {
  abbuchungenZumFremdbeleg,
  bucheFremdbelegMitUmsatz,
  eigenbelegSchema,
  eigenbelegZumUmsatz,
  fremdbelegBuchenSchema,
  fremdbelegSchema,
  ladeBelegZumUmsatz,
} from "../modules/belege/index.ts";
import { mitVoranmeldungFrage } from "../modules/umsatzsteuer/index.ts";
import { inBackground } from "./hintergrund.ts";
import { voranmeldungenSchema } from "./schemas.ts";

/* Belege vom Bankumsatz aus anlegen (modules/belege/umsatz-beleg.ts) und Fremdwährungsbelege mit ihrer Abbuchung buchen */

export const belegZumUmsatzFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const transactionId = z.uuid().safeParse(data.get("transactionId"));
    if (!transactionId.success) throw new UserError("Umsatz fehlt.");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
    if (file.size > MAX_DOCUMENT_SIZE) throw new UserError("Der Beleg ist größer als 20 MB.");
    return { transactionId: transactionId.data, file };
  })
  .handler(async ({ data, context }) =>
    ladeBelegZumUmsatz(
      context.user.id,
      data.transactionId,
      { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name },
      { background: inBackground },
    ),
  );

export const eigenbelegZumUmsatzFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eigenbelegSchema)
  .handler(({ data, context }) => eigenbelegZumUmsatz({ id: context.user.id, name: context.user.name }, data));

export const abbuchungenZumFremdbelegFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(fremdbelegSchema)
  .handler(({ data }) => abbuchungenZumFremdbeleg(data));

export const bucheFremdbelegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(fremdbelegBuchenSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) =>
    mitVoranmeldungFrage(data.voranmeldungen, async () => {
      await bucheFremdbelegMitUmsatz(context.user.id, data);
      return { ok: true };
    }),
  );
