import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { freieKorrekturAnlegen, freieKorrekturSchema } from "../modules/rechnungen/index.ts";
import { firmenPreisart, listCustomerChoicesWithCountry, loadCompany } from "../modules/stammdaten/index.ts";

/* Rechnungskorrektur ohne Rechnung in den Büchern (modules/rechnungen/openbuch/freie-korrektur.ts) */

export const getKorrekturVorgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [{ kleinunternehmer }, kunden, priceMode] = await Promise.all([loadCompany(), listCustomerChoicesWithCountry(), firmenPreisart()]);
    return { kleinunternehmer, kunden, priceMode };
  });

export const freieKorrekturAnlegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(freieKorrekturSchema)
  .handler(({ data, context }) => freieKorrekturAnlegen(context.user.id, data));
