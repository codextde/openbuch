import { PRICE_MODES, zahlungsbedingungSchema } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  archiviereZahlungsbedingung,
  belegbedingung,
  belegvorgaben,
  firmenPreisart,
  keineFremdeIban,
  kontakteJeBedingung,
  kundenMahnplan,
  listZahlungsbedingungen,
  setzeFirmenPreisart,
  setzeStandardbedingung,
  speichereZahlungsbedingung,
} from "../modules/stammdaten/index.ts";
import { detailId } from "./schemas.ts";

/** Alle Bedingungen samt archivierten mit der Zahl ihrer Kunden, dazu die Vorgabe für netto oder brutto */
export const getZahlungsbedingungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [bedingungen, kunden, priceMode] = await Promise.all([listZahlungsbedingungen({ archiviert: true }), kontakteJeBedingung(), firmenPreisart()]);
    return {
      priceMode,
      bedingungen: bedingungen.map((b) => ({
        ...belegbedingung(b),
        id: b.id,
        isDefault: b.isDefault,
        archiviert: b.archivedAt !== null,
        kunden: kunden.get(b.id) ?? 0,
      })),
    };
  });

/** Womit neue Belege an einen Kunden beginnen, für das Kontaktformular; null = neuer Kontakt */
export const getKontaktBelegvorgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string | null) => (id === null ? null : detailId(id)))
  .handler(async ({ data }) => {
    const [{ kunden, ...firma }, plan] = await Promise.all([belegvorgaben(), data ? kundenMahnplan(data) : null]);
    return { ...firma, kunde: (data && kunden[data]) || null, mahnplan: data ? { contactId: data, plan } : null };
  });

export const saveZahlungsbedingung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), bedingung: zahlungsbedingungSchema }))
  .handler(async ({ data, context }) => {
    // Ihr Satz steht auf jeder Rechnung mit dieser Bedingung
    await keineFremdeIban(context.user, data.bedingung);
    return belegbedingung(await speichereZahlungsbedingung(context.user.id, data.id, data.bedingung));
  });

export const archiveZahlungsbedingung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), archiviert: z.boolean() }))
  .handler(({ data, context }) => archiviereZahlungsbedingung(context.user.id, data.id, data.archiviert));

export const setStandardbedingung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable() }))
  .handler(({ data, context }) => setzeStandardbedingung(context.user.id, data.id));

export const setFirmenPreisart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ priceMode: z.enum(PRICE_MODES) }))
  .handler(({ data, context }) => setzeFirmenPreisart(context.user.id, data.priceMode));
