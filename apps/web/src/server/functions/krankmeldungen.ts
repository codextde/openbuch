import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import { arbeitsbescheinigungSeite, krankheitSeite, krankmeldungSchema, loescheKrankmeldung, saveKrankmeldung } from "../modules/lohn/index.ts";
import { dokumentAblegen, dokumenteZurAbwesenheit } from "../modules/personalakte/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

export const getKrankheit = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const seite = await krankheitSeite(data, today());
    return seite && { ...seite, dokumente: await dokumenteZurAbwesenheit(data) };
  });

export const getArbeitsbescheinigung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data }) => arbeitsbescheinigungSeite(data, today()));

/** Antwort der Krankenkasse mit der Datei dazu, wenn es eine gibt; sie kommt in die Personalakte */
export const saveKrankmeldungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    if (file instanceof File && file.size > MAX_DOCUMENT_SIZE) throw new UserError(`${file.name}: größer als 20 MB.`);
    const werte = Object.fromEntries([...data].filter(([key, wert]) => key !== "file" && wert !== ""));
    return { file: file instanceof File && file.size > 0 ? file : null, input: krankmeldungSchema.parse(werte) };
  })
  .handler(async ({ data: { file, input }, context }) => {
    const seite = await krankheitSeite(input.abwesenheitId, today());
    if (!seite) throw new UserError("Die Krankheit gibt es nicht mehr.");
    if (file) {
      await dokumentAblegen(
        context.user.id,
        { employeeId: seite.person.id, art: "krankmeldung", zeit: input.von ?? seite.abwesenheit.von, abwesenheitId: input.abwesenheitId },
        { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name },
      );
    }
    await saveKrankmeldung(context.user.id, input, today());
    return { ok: true };
  });

export const loescheKrankmeldungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheKrankmeldung(context.user.id, data.id);
    return { ok: true };
  });
