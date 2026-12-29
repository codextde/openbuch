import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, verkaufMiddleware } from "../middleware.ts";
import { belegKontaktZuordnen } from "../modules/rechnungen/index.ts";
import { laufkundschaftFuerBeleg } from "../modules/stammdaten/index.ts";

/** Kontakt der Laufkundschaft für einen Beleg an einen Einmalkunden; entsteht beim ersten Mal */
export const holeLaufkundschaft = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .handler(({ context }) => laufkundschaftFuerBeleg(context.user.id));

/** Festgeschriebenen Beleg an die Laufkundschaft dem Kontakt zuordnen, der aus seinem Empfänger entstanden ist */
export const ordneBelegZu = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ art: z.enum(["rechnung", "angebot"]), id: z.uuid(), contactId: z.uuid() }))
  .handler(({ data, context }) =>
    belegKontaktZuordnen(context.user.id, data.art === "rechnung" ? { invoiceId: data.id } : { quoteId: data.id }, data.contactId),
  );
