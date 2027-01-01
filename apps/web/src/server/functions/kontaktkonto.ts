import { createServerFn } from "@tanstack/react-start";
import { notFound } from "@tanstack/react-router";
import { z } from "zod";
import { KONTO_SEITEN } from "../../lib/konto-auswahl.ts";
import { authMiddleware } from "../middleware.ts";
import { kontaktKennzahlen, kontaktkonto } from "../modules/auswertungen/index.ts";
import { today } from "../today.ts";
import { detailId, zeitraumSchema } from "./schemas.ts";

/** Kundenkonto oder Lieferantenkonto eines Kontakts im Zeitraum; ohne `seite` das seiner Rolle */
export const holeKontaktkonto = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), seite: z.enum(KONTO_SEITEN).nullable(), zeitraum: zeitraumSchema }))
  .handler(async ({ data }) => {
    const ergebnis = await kontaktkonto(data.id, data.seite, data.zeitraum, today());
    if (!ergebnis) throw notFound();
    const { kontakt, empfaenger, ...rest } = ergebnis;
    const { id, name, isCustomer, isSupplier, systemkontakt, isSammelkontakt } = kontakt;
    return {
      ...rest,
      empfaenger: empfaenger?.map(({ rechnungId, name: person, saldo, problem }) => ({ rechnungId, name: person, saldo, problem })),
      kontakt: { id, name, isCustomer, isSupplier, systemkontakt, isSammelkontakt },
    };
  });

/** Die vier Zahlen oben auf der Seite eines Kontakts */
export const holeKontaktKennzahlen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data }) => kontaktKennzahlen(data, today()));
