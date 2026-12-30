import { createServerFn } from "@tanstack/react-start";
import { db } from "../db/index.ts";
import { authMiddleware } from "../middleware.ts";
import { eigeneRechnungen, freieKorrekturAnlegen, freieKorrekturSchema } from "../modules/rechnungen/index.ts";
import { firmenPreisart, listCustomerChoicesWithCountry, loadCompany } from "../modules/stammdaten/index.ts";

/* Rechnungskorrektur ohne Rechnung in den Büchern (modules/rechnungen/openbuch/freie-korrektur.ts) */

export const getKorrekturVorgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [{ kleinunternehmer }, kunden, priceMode] = await Promise.all([loadCompany(), listCustomerChoicesWithCountry(), firmenPreisart()]);
    return { kleinunternehmer, kunden, priceMode };
  });

/** Legt den Entwurf an; `eigene` nennt stattdessen die Rechnungen, die in OpenBuch stehen und dort korrigiert werden */
export const freieKorrekturAnlegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(freieKorrekturSchema)
  .handler(async ({ data, context }) => {
    const eigene = await eigeneRechnungen(db, data);
    return eigene.length > 0 ? { id: null, eigene } : { ...(await freieKorrekturAnlegen(context.user.id, data)), eigene };
  });
