import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  aboSchema,
  artenFuer,
  ladeBenachrichtigungen,
  ladeGeraete,
  schalteAus,
  schalteEin,
  sendeProbe,
  setzeGelesen,
  speichereWahl,
  ungelesen,
  wahlFuerFormular,
  wahlSchema,
} from "../modules/benachrichtigung/index.ts";
import { loadMailSettings } from "../modules/mail/index.ts";
import { betrachter } from "../rechte/betrachter.ts";
import { ssoOnly } from "../sso-policy.ts";

/** Benachrichtigungen: jede Person sieht und stellt nur ihre eigenen */
export const holeBenachrichtigungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const wer = betrachter(context.user);
    const [liste, wahl, push, mailZugang] = await Promise.all([
      ladeBenachrichtigungen(wer),
      wahlFuerFormular(context.user.id),
      ladeGeraete(context.user.id),
      loadMailSettings(),
    ]);
    return {
      liste,
      arten: artenFuer(wer),
      wahl,
      push,
      adresse: context.user.email,
      mail: ssoOnly() ? ("sso" as const) : mailZugang ? ("ja" as const) : ("fehlt" as const),
    };
  });

export const zaehleUngelesene = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({ ungelesen: await ungelesen(betrachter(context.user)) }));

export const markiereGelesen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable() }))
  .handler(async ({ data, context }) => {
    await setzeGelesen(context.user.id, data.id);
    return { ungelesen: await ungelesen(betrachter(context.user)) };
  });

export const speichereBenachrichtigungWahl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wahlSchema)
  .handler(async ({ data, context }) => {
    await speichereWahl(context.user.id, data);
    return { ok: true };
  });

/** Mitteilungen auf dem Gerät, von dem der Aufruf kommt */
export const schalteGeraetEin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(aboSchema)
  .handler(async ({ data, context }) => {
    await schalteEin(context.user.id, data);
    return { ok: true };
  });

export const schalteGeraetAus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await schalteAus(context.user.id, data.id);
    return { ok: true };
  });

export const probiereGeraete = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await sendeProbe(context.user.id);
    return { ok: true };
  });
