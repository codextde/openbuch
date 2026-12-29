import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ZAHLUNGSANBIETER } from "../db/openbuch/online-zahlung.ts";
import { authMiddleware } from "../middleware.ts";
import {
  loadPaymentSettings,
  loadPortalSettings,
  paymentSettingsSchema,
  portalOrigin,
  savePaymentSettings,
  setOnlineErlaubt,
} from "../modules/kundenlinks/index.ts";
import {
  alsZugeordnetMarkieren,
  anbieterUebersicht,
  entferneZugang,
  letzteZahlungen,
  meldungsadresse,
  onlineZahlungZur,
  pruefeZugang,
  speichereZugang,
  zugangSchema,
} from "../modules/online-zahlung/index.ts";

export const getOnlineZahlung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [settings, portal, anbieter, zahlungen] = await Promise.all([loadPaymentSettings(), loadPortalSettings(), anbieterUebersicht(), letzteZahlungen()]);
    const origin = portalOrigin(portal);
    return {
      settings,
      portalAktiv: portal.active,
      https: origin.startsWith("https://"),
      anbieter: anbieter.map((a) => ({ ...a, meldungsadresse: meldungsadresse(origin, a.provider) })),
      zahlungen,
    };
  });

export const saveOnlineZahlung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(paymentSettingsSchema)
  .handler(({ data, context }) => savePaymentSettings(context.user.id, data));

export const saveZahlungszugang = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zugangSchema)
  .handler(async ({ data, context }) => {
    await speichereZugang(context.user.id, data);
    return { ok: true };
  });

const anbieterSchema = z.enum(ZAHLUNGSANBIETER);

export const pruefeZahlungszugang = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(anbieterSchema)
  .handler(async ({ data, context }) => {
    await pruefeZugang(context.user.id, data);
    return { ok: true };
  });

export const removeZahlungszugang = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(anbieterSchema)
  .handler(async ({ data, context }) => {
    await entferneZugang(context.user.id, data);
    return { ok: true };
  });

export const getRechnungOnlineZahlung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => onlineZahlungZur(data));

export const setRechnungOnlineZahlung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ invoiceId: z.uuid(), enabled: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setOnlineErlaubt(context.user.id, data.invoiceId, data.enabled);
    return { ok: true };
  });

export const markiereZahlungZugeordnet = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await alsZugeordnetMarkieren(context.user.id, data);
    return { ok: true };
  });
