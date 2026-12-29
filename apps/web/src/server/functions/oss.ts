import { kalenderjahr, OSS_BEHANDLUNG_KEYS, ossQuartalAus } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  entferneOssWechsel,
  nimmOssMeldungZurueck,
  ossMeldung,
  ossQuartale,
  ossZahlungen,
  speichereOssWechsel,
  vermerkeOssMeldung,
} from "../modules/oss/index.ts";
import { euSchwellenStand, ossUnpassend, uebernehmeOss } from "../modules/rechnungen/index.ts";
import { ladeOssWechsel, loadCompany } from "../modules/stammdaten/index.ts";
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
    const [wechsel, quartale, zahlungen, unpassend, stand, { kleinunternehmer }] = await Promise.all([
      ladeOssWechsel(),
      ossQuartale(heute),
      ossZahlungen(),
      ossUnpassend(heute),
      euSchwellenStand(kalenderjahr(heute)),
      loadCompany(),
    ]);
    const { rechnungen, ...schwelle } = stand;
    // Ab hier mit deutscher Steuer gestellt, obwohl die des Ziellands gilt: vor dem Eintrag des Wechsels festgeschrieben
    return { heute, wechsel, quartale, zahlungen, unpassend, schwelle, rechnungen: rechnungen.length, kleinunternehmer };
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
