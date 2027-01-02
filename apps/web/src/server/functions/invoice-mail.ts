import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  belegMailDraft,
  bestaetigungMailDraft,
  bestaetigungMailSchema,
  cancelScheduledMail,
  dateienAusFormular,
  dismissUndelivered,
  dunningMailDraft,
  invoiceMailDraft,
  invoiceMailSchema,
  manualDispatchSchema,
  markDispatched,
  offeneRechnungenMailDraft,
  outgoingMailSchema,
  planMail,
  quoteMailDraft,
  ratenzahlungMailDraft,
  ruecknahmeMailDraft,
  scheduleDraft,
  sendBelegMail,
  sendBestaetigungMail,
  sendDunningMail,
  sendInvoiceMail,
  sendOffeneRechnungenMail,
  sendQuoteMail,
  sendQuoteReminderMail,
  sendRatenzahlungMail,
  sendRuecknahmeMail,
  uebersichtMailSchema,
  unmarkDispatched,
} from "../modules/rechnungen/index.ts";
import { authMiddleware, verkaufMiddleware } from "../middleware.ts";
import { hatRecht } from "../rechte/konto.ts";
import { nurAngebot } from "../rechte/versand.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Beleg ohne Zahlung und Entwurf zur Durchsicht (openbuch/beleg-mail.ts) */
const BELEGE = ["lieferschein", "rechnungsentwurf", "angebotsentwurf"] as const;

/**
 * Bei der Übersicht offener Rechnungen (#4060) ist `id` der Kontakt, bei der Auftragsbestätigung auf Abruf (#4386) das Angebot, bei
 * der Rücknahme die zurückgenommene Mahnung, sonst der Beleg
 */
const target = z.object({
  kind: z.enum([
    "rechnung",
    "mahnung",
    "angebot",
    "nachfassen",
    "auftragsbestaetigung",
    "abrufbestaetigung",
    "uebersicht",
    "ratenzahlung",
    "ruecknahme",
    ...BELEGE,
  ]),
  id: z.uuid(),
});

/** Der geplante Versand, wie ihn die Seite zeigte (#4062) */
const seen = z.object({ id: z.uuid(), unresolved: z.boolean() }).nullable().default(null);

/** Rechnung und Angebot kennen Zusatzanhänge zur Auswahl, Auftragsbestätigung (#4386), Mahnung und Ratenzahlung (#4065) nicht */
const outgoing = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rechnung"), id: z.uuid(), mail: invoiceMailSchema, seen }),
  z.object({ kind: z.literal("mahnung"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.literal("angebot"), id: z.uuid(), mail: invoiceMailSchema, seen }),
  z.object({ kind: z.literal("nachfassen"), id: z.uuid(), mail: invoiceMailSchema }),
  z.object({ kind: z.enum(["auftragsbestaetigung", "abrufbestaetigung"]), id: z.uuid(), mail: bestaetigungMailSchema }),
  z.object({ kind: z.literal("uebersicht"), id: z.uuid(), mail: uebersichtMailSchema }),
  z.object({ kind: z.literal("ratenzahlung"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.literal("ruecknahme"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.enum(BELEGE), id: z.uuid(), mail: invoiceMailSchema }),
]);

/** Planen lassen sich Rechnung und Angebot, weder Auftragsbestätigung noch Mahnung oder Nachfassen (#4062) */
const plannable = z.object({ kind: z.enum(["rechnung", "angebot"]), id: z.uuid() });

/** Vorschlag für Empfänger, Betreff und Text samt Anhängen */
export const getMailDraft = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(target)
  .handler(({ data, context }) => {
    nurAngebot(context.user, data.kind);
    const { name } = context.user;
    if (data.kind === "rechnung") return invoiceMailDraft(data.id, name);
    if (data.kind === "mahnung") return dunningMailDraft(data.id, name);
    if (data.kind === "uebersicht") return offeneRechnungenMailDraft(data.id, name);
    if (data.kind === "ratenzahlung") return ratenzahlungMailDraft(data.id, name);
    if (data.kind === "ruecknahme") return ruecknahmeMailDraft(data.id, name);
    if (data.kind === "angebot" || data.kind === "nachfassen") return quoteMailDraft(data.id, name, data.kind);
    if (data.kind === "auftragsbestaetigung" || data.kind === "abrufbestaetigung") return bestaetigungMailDraft({ kind: data.kind, id: data.id }, name);
    return belegMailDraft(data.kind, data.id, name);
  });

export const sendDocumentMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(outgoing)
  .handler(async ({ data: eingabe, context }) => {
    nurAngebot(context.user, eingabe.kind);
    const data = await dateienAusFormular(eingabe, hatRecht(context.user, "kontakte", "lesen"));
    if (data.kind === "rechnung") return sendInvoiceMail(context.user.id, data.id, data.mail, data.seen);
    if (data.kind === "mahnung") return sendDunningMail(context.user.id, data.id, data.mail);
    if (data.kind === "uebersicht") return sendOffeneRechnungenMail(context.user.id, data.id, data.mail);
    if (data.kind === "ratenzahlung") return sendRatenzahlungMail(context.user.id, data.id, data.mail);
    if (data.kind === "ruecknahme") return sendRuecknahmeMail(context.user.id, data.id, data.mail);
    if (data.kind === "nachfassen") return sendQuoteReminderMail(context.user.id, data.id, data.mail);
    if (data.kind === "angebot") return sendQuoteMail(context.user.id, data.id, data.mail, data.seen);
    if (data.kind === "auftragsbestaetigung" || data.kind === "abrufbestaetigung")
      return sendBestaetigungMail(context.user.id, { kind: data.kind, id: data.id }, data.mail);
    return sendBelegMail(context.user.id, data.kind, data.id, data.mail);
  });

/** Vorgeschlagener Termin und, was schon geplant ist */
export const getScheduleDraft = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(plannable)
  .handler(({ data, context }) => {
    nurAngebot(context.user, data.kind);
    return scheduleDraft(data);
  });

/** Plant den Versand oder ändert den geplanten; `hour` ist die volle Stunde in Berliner Zeit */
export const planDocumentMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(plannable.extend({ mail: invoiceMailSchema, seen, date: z.iso.date(), hour: z.number().int().min(0).max(23) }))
  .handler(async ({ data, context }) => {
    nurAngebot(context.user, data.kind);
    const { kind, id, mail, ...time } = await dateienAusFormular(data, hatRecht(context.user, "kontakte", "lesen"));
    await planMail(context.user.id, { kind, id }, mail, time);
  });

export const cancelPlannedMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(plannable.extend({ seen }))
  .handler(async ({ data: { seen: gezeigt, ...doc }, context }) => {
    nurAngebot(context.user, doc.kind);
    await cancelScheduledMail(context.user.id, doc, gezeigt);
  });

/** Hakt den Hinweis auf eine unzustellbare Mail ab (#4222); der Versand im Protokoll bleibt, wie er ist */
export const dismissUndeliveredMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.object({ kind: z.enum(["rechnung", "angebot", "auftragsbestaetigung"]), id: z.uuid(), bounceIds: z.array(z.uuid()).min(1).max(500) }))
  .handler(async ({ data: { bounceIds, ...doc }, context }) => {
    nurAngebot(context.user, doc.kind);
    await dismissUndelivered(context.user.id, doc, bounceIds, { ohneBestaetigungen: context.user.role === "vertrieb" });
  });

/** „Als versendet markieren …“ an der Rechnung (#4488), gesendet wird dabei nichts */
export const markDispatchedFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(manualDispatchSchema)
  .handler(({ data, context }) => markDispatched(context.user.id, data, today()));

export const unmarkDispatchedFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => unmarkDispatched(context.user.id, data));
