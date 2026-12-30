import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import {
  abgelaufeneMails,
  antwortadresseGeaendert,
  bounceCheckStatus,
  deleteMailSettings,
  lastMails,
  loadMailSettings,
  mailPreferencesSchema,
  saveMailPreferences,
  mailSettingsSchema,
  mailSettingsSummary,
  postfachStand,
  mailSignatureSchema,
  mailTemplatesSchema,
  mailTargetChanged,
  saveMailSettings,
  saveMailSignature,
  saveMailTemplates,
  sendTestMail,
  SMTP_PRESETS,
  systemRecipient,
} from "../modules/mail/index.ts";
import { warneVorPostwechsel } from "../modules/konto/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";

export const getMailSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({
    settings: await mailSettingsSummary(),
    systemRecipient: await systemRecipient(),
    presets: SMTP_PRESETS,
    /** Client bei Google und Microsoft und die Adresse der Weiterleitung */
    postfaecher: await postfachStand(),
    last: await lastMails(),
    /** Kopien gesendeter E-Mails nach ihrer Aufbewahrungsfrist */
    abgelaufen: await abgelaufeneMails(),
    /** Suche nach Zustellberichten (#4222) */
    bounceCheck: await bounceCheckStatus(),
    /** Vorgabe für den Absendernamen, solange keiner eingetragen ist */
    companyName: (await loadCompany()).name,
  }));

/** Karte „E-Mail-Vorlagen“ (#2501): Vorlagen, benannte Vorlagen und die der Markenprofile (#245), ohne den Zugang */
export const saveMailTemplatesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailTemplatesSchema)
  .handler(async ({ data, context }) => {
    await saveMailTemplates(context.user.id, data);
    return { ok: true };
  });

/** Karte „Signatur“ (#4021): Signatur und Schalter für das Logo, dazu die der Markenprofile, ohne den Zugang */
export const saveMailSignatureFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailSignatureSchema)
  .handler(async ({ data, context }) => {
    await saveMailSignature(context.user.id, data);
    return { ok: true };
  });

export const saveMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailSettingsSchema)
  .handler(async ({ data, context }) => {
    const wechsel = await mailTargetChanged(data);
    if (wechsel) requireFreshLogin(context.user.signedInAt, "Den E-Mail-Zugang änderst du");
    else if (await antwortadresseGeaendert(data.replyTo)) requireFreshLogin(context.user.signedInAt, "Die Antwortadresse änderst du");
    if (wechsel) await warneVorPostwechsel("Der E-Mail-Zugang von OpenBuch ändert sich gerade. Diese E-Mail kommt noch über den bisherigen.");
    await saveMailSettings(context.user.id, data);
    return { ok: true };
  });

export const saveMailPreferencesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailPreferencesSchema)
  .handler(async ({ data, context }) => {
    if (await antwortadresseGeaendert(data.replyTo)) requireFreshLogin(context.user.signedInAt, "Die Antwortadresse änderst du");
    await saveMailPreferences(context.user.id, data);
    return { ok: true };
  });

export const sendMailTest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => sendTestMail(context.user.id));

/** Test-Mail unter dem Absender eines Markenprofils (#245) */
export const sendMarkenTestMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => sendTestMail(context.user.id, data));

export const removeMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    if ((await loadMailSettings())?.postfach) requireFreshLogin(context.user.signedInAt, "Den E-Mail-Zugang änderst du");
    await warneVorPostwechsel("Der E-Mail-Zugang von OpenBuch wird gerade entfernt. Diese E-Mail kommt noch darüber, weitere vorerst nicht.");
    await deleteMailSettings(context.user.id);
    return { ok: true };
  });
