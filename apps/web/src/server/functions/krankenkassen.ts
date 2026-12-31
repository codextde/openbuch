import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import {
  ersteSaetzeSchema,
  getKasse,
  holeStammdatendatei,
  kassenAuswahl,
  kassenSeite,
  kassensatzSchema,
  kassenUebernahmeSchema,
  kasseSchema,
  loescheKasse,
  loescheKassensatz,
  saveKasse,
  saveKassensatz,
  saveU1Teilnahme,
  stammdatenAbgleich,
  STAMMDATENDATEI_MAX,
  u1TeilnahmeSchema,
  uebernehmeStammdaten,
} from "../modules/lohn/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { detailId } from "./schemas.ts";

export const getKrankenkassen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ jahr: z.number().int().min(2025).max(2100) }))
  .handler(({ data }) => kassenSeite(data.jahr));

export const getKrankenkasse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const kasse = await getKasse(data);
    return kasse ? { ...kasse, createdAt: undefined, updatedAt: undefined } : null;
  });

/** Kassen und Kostenstellen zur Auswahl im Formular des Mitarbeiters */
export const getKassenAuswahl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({
    ...(await kassenAuswahl()),
    // Die Lohndaten halten die Kennung fest, sie ändert sich nie
    kostenstellen: (await kostenstellenZurWahl()).map((k) => ({ ...k, id: k.code })),
  }));

export const saveKrankenkasseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ kasse: kasseSchema, satz: ersteSaetzeSchema.nullable() }))
  .handler(async ({ data, context }) => {
    const id = await saveKasse(context.user.id, data.kasse);
    if (data.satz) await saveKassensatz(context.user.id, { ...data.satz, kasseId: id });
    return { id };
  });

export const saveKassensatzFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassensatzSchema)
  .handler(async ({ data, context }) => {
    await saveKassensatz(context.user.id, data);
    return { ok: true };
  });

export const loescheKassensatzFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await loescheKassensatz(context.user.id, data);
    return { ok: true };
  });

export const loescheKrankenkasseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await loescheKasse(context.user.id, data);
    return { ok: true };
  });

export const saveU1TeilnahmeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(u1TeilnahmeSchema)
  .handler(async ({ data, context }) => {
    await saveU1Teilnahme(context.user.id, data);
    return { ok: true };
  });

/** Eigene Kassen gegen die Stammdatendatei: die hochgeladene, ohne Datei die aktuelle von der ITSG */
export const gleicheStammdatenAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    return data;
  })
  .handler(async ({ data }) => {
    const datei = data.get("datei");
    if (!(datei instanceof File)) return stammdatenAbgleich(await holeStammdatendatei());
    if (datei.size > STAMMDATENDATEI_MAX) throw new UserError("Die Datei ist größer als 20 MB.");
    return stammdatenAbgleich(new Uint8Array(await datei.arrayBuffer()));
  });

export const uebernehmeStammdatenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kassenUebernahmeSchema)
  .handler(async ({ data, context }) => {
    await uebernehmeStammdaten(context.user.id, data);
    return { ok: true };
  });
