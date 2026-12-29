import { skontoAusText } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import {
  belegzahlungSchema,
  erfasseBelegzahlung,
  setzeAbbuchung,
  setzeZahlungsangaben,
  storniereBelegzahlung,
  zahlungsangabenSchema,
  zahlungshinweise,
} from "../modules/bank/index.ts";
import { belegText } from "../modules/belege/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

export const setzeZahlungsangabenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zahlungsangabenSchema)
  .handler(async ({ data, context }) => {
    await setzeZahlungsangaben(context.user.id, data);
    return { ok: true };
  });

/** „Wird abgebucht“ in der Auswahl „Bezahlung“ */
export const setzeAbbuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid(), abbuchung: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setzeAbbuchung(context.user.id, data.documentId, data.abbuchung);
    return { ok: true };
  });

/** Skonto aus dem Text des Belegs, als Vorschlag im Formular; null ohne lesbaren Text oder bei mehreren Stufen */
export const getSkontoVorschlag = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => skontoAusText(await belegText(data)));

export const erfasseBelegzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belegzahlungSchema)
  .handler(({ data, context }) => erfasseBelegzahlung(context.user.id, data, today()));

export const storniereBelegzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await storniereBelegzahlung(context.user.id, data, today());
    return { ok: true };
  });

/** Laufendes Skonto und ausbleibende Abbuchungen für die Übersicht; bezahlen ist Sache des Inhabers */
export const getZahlungshinweise = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(({ context }) => (context.user.role === "inhaber" ? zahlungshinweise(today()) : { skonto: [], abbuchungen: [] }));
