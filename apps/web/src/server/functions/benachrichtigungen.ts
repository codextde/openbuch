import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  aboSchema,
  artenFuer,
  gibFrei,
  giltHier,
  ladeBenachrichtigungen,
  ladeGeraete,
  mailStoerung,
  schalteAus,
  schalteEin,
  sendeProbe,
  setzeGelesen,
  speichereWahl,
  ungelesen,
  wahlFuerFormular,
  wahlSchema,
} from "../modules/benachrichtigung/index.ts";
import { hatEigeneUnterlagen } from "../modules/lohn/index.ts";
import { loadMailSettings } from "../modules/mail/index.ts";
import { betrachter } from "../rechte/betrachter.ts";
import { sitzungsId } from "../sitzungs-id.ts";
import { ssoOnly } from "../sso-policy.ts";
import { today } from "../today.ts";

/** Mit den eigenen Unterlagen, die an keinem Recht hängen */
const ich = async (user: Parameters<typeof betrachter>[0]) => betrachter({ ...user, unterlagen: await hatEigeneUnterlagen(user.id, today()) });

/** Benachrichtigungen: jede Person sieht und stellt nur ihre eigenen */
export const holeBenachrichtigungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const wer = await ich(context.user);
    const { id, email } = context.user;
    const [liste, wahl, push, mailZugang, stoerung] = await Promise.all([
      ladeBenachrichtigungen(wer),
      wahlFuerFormular(id),
      ladeGeraete(id),
      loadMailSettings(),
      mailStoerung(id, email),
    ]);
    return {
      liste,
      arten: artenFuer(wer),
      wahl,
      push,
      adresse: email,
      stoerung,
      mail: ssoOnly() ? ("sso" as const) : mailZugang ? ("ja" as const) : ("fehlt" as const),
    };
  });

export const zaehleUngelesene = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({ ungelesen: await ungelesen(await ich(context.user)) }));

export const markiereGelesen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable() }))
  .handler(async ({ data, context }) => {
    await setzeGelesen(context.user.id, data.id);
    return { ungelesen: await ungelesen(await ich(context.user)) };
  });

export const speichereBenachrichtigungWahl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wahlSchema)
  .handler(async ({ data, context }) => {
    await speichereWahl(context.user.id, data);
    return { ok: true };
  });

/**
 * Mitteilungen auf dem Gerät, von dem der Aufruf kommt. Sie enden mit der Sitzung; nach dem nächsten Anmelden meldet der Browser
 * sich mit `fuer` von selbst wieder an, aber nur bei der Person, die dort eingeschaltet hat (geraet.ts). Mit
 * mehreren Firmen gilt es nur in der, in der sie eingeschaltet hat (`wo`).
 */
export const schalteGeraetEin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ abo: aboSchema, fuer: z.string().max(200).nullable(), wo: z.enum(["hier", "frueher", "anderswo"]) }))
  .handler(async ({ data: { abo, fuer, wo }, context }) => {
    const { id } = context.user;
    if (fuer !== null && fuer !== id) {
      await gibFrei(abo.adresse);
      return { person: null, an: false };
    }
    const an = giltHier(wo);
    if (an) await schalteEin(id, await sitzungsId(), abo);
    return { person: id, an };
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
