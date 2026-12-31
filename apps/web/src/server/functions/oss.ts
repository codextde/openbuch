import { kalenderjahr, OSS_BEHANDLUNG_KEYS, ossQuartalAus } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  entferneOssAnmeldung,
  entferneOssWechsel,
  nimmOssMeldungZurueck,
  ossMeldung,
  ossStand,
  ossZahlungen,
  speichereOssAnmeldung,
  speichereOssWechsel,
  vermerkeOssMeldung,
} from "../modules/oss/index.ts";
import {
  euSchwellenStand,
  euVerkaeufeJahr,
  euVerkaeufeSchema,
  ossMitDeutscherSteuer,
  ossUnpassend,
  setzeEuVerkaeufe,
  uebernehmeOss,
} from "../modules/rechnungen/index.ts";
import { ladeOssEinstellung, ladeOssWechsel, loadCompany } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";

const quartalSchema = z.string().transform((key, ctx) => {
  const quartal = ossQuartalAus(key);
  if (quartal) return quartal;
  ctx.addIssue({ code: "custom", message: "Kein Quartal" });
  return z.NEVER;
});

export const getOss = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const heute = today();
    const [wechsel, { eintraege, registrierungen }, { quartale, direkt }, zahlungen, unpassend, ersetzen, stand, { kleinunternehmer }] = await Promise.all([
      ladeOssWechsel(),
      ladeOssEinstellung(),
      ossStand(heute),
      ossZahlungen(),
      ossUnpassend(heute),
      ossMitDeutscherSteuer(),
      euSchwellenStand(kalenderjahr(heute)),
      loadCompany(),
    ]);
    const { rechnungen: _rechnungen, ...schwelle } = stand;
    return { heute, wechsel, eintraege, registrierungen, quartale, direkt, zahlungen, unpassend, ersetzen, schwelle, kleinunternehmer };
  });

export const getOssMeldung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(quartalSchema)
  .handler(async ({ data }) => ({ heute: today(), meldung: await ossMeldung(data, today()) }));

export const saveOssWechsel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.discriminatedUnion("verfahren", [
      z.object({ verfahren: z.literal("zielland"), ab: z.iso.date(), grund: z.enum(["schwelle", "verzicht"]) }),
      z.object({ verfahren: z.literal("inland"), ab: z.iso.date(), grund: z.null() }),
    ]),
  )
  .handler(({ data, context }) => speichereOssWechsel(context.user.id, data));

export const removeOssWechsel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.iso.date())
  .handler(({ data, context }) => entferneOssWechsel(context.user.id, data));

export const saveOssAnmeldung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().optional(), von: z.iso.date(), bis: z.iso.date().nullable() }))
  .handler(({ data, context }) => speichereOssAnmeldung(context.user.id, data));

export const removeOssAnmeldung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => entferneOssAnmeldung(context.user.id, data));

export const fileOssMeldung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ quartal: quartalSchema, abgegebenAm: z.iso.date(), kennung: z.string().max(200_000) }))
  .handler(({ data: { quartal, ...eingabe }, context }) => vermerkeOssMeldung(context.user.id, quartal, eingabe, today()));

export const withdrawOssMeldung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(quartalSchema)
  .handler(({ data, context }) => nimmOssMeldungZurueck(context.user.id, data));

export const adoptOss = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), treatment: z.enum(OSS_BEHANDLUNG_KEYS) }))
  .handler(({ data, context }) => uebernehmeOss(context.user.id, data.id, data.treatment));

/** Verkäufe ohne Rechnung mit deutscher Umsatzsteuer aus dem Jahr und dem Vorjahr, für die Schwelle von 10.000 € */
export const getEuVerkaeufe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ jahr: z.number().int().min(2000).max(9998) }))
  .handler(({ data }) => euVerkaeufeJahr(data.jahr));

export const saveEuVerkaeufe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(euVerkaeufeSchema)
  .handler(({ data, context }) => setzeEuVerkaeufe(context.user.id, data));
