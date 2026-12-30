import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  belegMailDraft,
  cancelScheduledMail,
  dunningMailDraft,
  invoiceMailDraft,
  invoiceMailSchema,
  offeneRechnungenMailDraft,
  outgoingMailSchema,
  planMail,
  quoteMailDraft,
  ratenzahlungMailDraft,
  ruecknahmeMailDraft,
  scheduleDraft,
  sendBelegMail,
  sendDunningMail,
  sendInvoiceMail,
  sendOffeneRechnungenMail,
  sendQuoteMail,
  sendQuoteReminderMail,
  sendRatenzahlungMail,
  sendRuecknahmeMail,
  uebersichtMailSchema,
} from "../modules/rechnungen/index.ts";
import { UserError } from "../errors.ts";
import { verkaufMiddleware } from "../middleware.ts";

/** Beleg ohne Zahlung und Entwurf zur Durchsicht (openbuch/beleg-mail.ts) */
const BELEGE = ["bestaetigung", "lieferschein", "rechnungsentwurf", "angebotsentwurf"] as const;

/** Bei der Übersicht offener Rechnungen (#4060) ist `id` der Kontakt, bei der Rücknahme die zurückgenommene Mahnung, sonst der Beleg */
const target = z.object({
  kind: z.enum(["rechnung", "mahnung", "angebot", "nachfassen", "uebersicht", "ratenzahlung", "ruecknahme", ...BELEGE]),
  id: z.uuid(),
});

/** Der geplante Versand, wie ihn die Seite zeigte (#4062) */
const seen = z.object({ id: z.uuid(), unresolved: z.boolean() }).nullable().default(null);

/** Rechnung und Angebot kennen Zusatzanhänge zur Auswahl, Mahnung und Ratenzahlung (#4065) nicht */
const outgoing = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rechnung"), id: z.uuid(), mail: invoiceMailSchema, seen }),
  z.object({ kind: z.literal("mahnung"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.literal("angebot"), id: z.uuid(), mail: invoiceMailSchema, seen }),
  z.object({ kind: z.literal("nachfassen"), id: z.uuid(), mail: invoiceMailSchema }),
  z.object({ kind: z.literal("uebersicht"), id: z.uuid(), mail: uebersichtMailSchema }),
  z.object({ kind: z.literal("ratenzahlung"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.literal("ruecknahme"), id: z.uuid(), mail: outgoingMailSchema }),
  z.object({ kind: z.enum(BELEGE), id: z.uuid(), mail: invoiceMailSchema }),
]);

/** Planen lassen sich Rechnung und Angebot, weder Mahnung noch Nachfassen (#4062) */
const plannable = z.object({ kind: z.enum(["rechnung", "angebot"]), id: z.uuid() });

const FUER_VERTRIEB = new Set(["angebot", "nachfassen", "angebotsentwurf"]);

/** „vertrieb“ versendet Angebote, keine Rechnungen und Mahnungen (#607); Unterlagen am Kontakt sieht er nicht */
function nurAngebot(role: string, kind: string, mail?: { dateien?: { art: string }[] | undefined }) {
  if (role !== "vertrieb") return;
  if (!FUER_VERTRIEB.has(kind)) throw new UserError("Rechnungen und Mahnungen versendet der Inhaber.");
  if (mail?.dateien?.some((datei) => datei.art === "unterlage")) throw new UserError("Unterlagen am Kontakt verschickt der Inhaber.");
}

/** Vorschlag für Empfänger, Betreff und Text samt Anhängen */
export const getMailDraft = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(target)
  .handler(({ data, context }) => {
    nurAngebot(context.user.role, data.kind);
    const { name } = context.user;
    if (data.kind === "rechnung") return invoiceMailDraft(data.id, name);
    if (data.kind === "mahnung") return dunningMailDraft(data.id, name);
    if (data.kind === "uebersicht") return offeneRechnungenMailDraft(data.id, name);
    if (data.kind === "ratenzahlung") return ratenzahlungMailDraft(data.id, name);
    if (data.kind === "ruecknahme") return ruecknahmeMailDraft(data.id, name);
    if (data.kind === "angebot" || data.kind === "nachfassen") return quoteMailDraft(data.id, name, data.kind);
    return belegMailDraft(data.kind, data.id, name);
  });

export const sendDocumentMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(outgoing)
  .handler(({ data, context }) => {
    nurAngebot(context.user.role, data.kind, data.mail);
    if (data.kind === "rechnung") return sendInvoiceMail(context.user.id, data.id, data.mail, data.seen);
    if (data.kind === "mahnung") return sendDunningMail(context.user.id, data.id, data.mail);
    if (data.kind === "uebersicht") return sendOffeneRechnungenMail(context.user.id, data.id, data.mail);
    if (data.kind === "ratenzahlung") return sendRatenzahlungMail(context.user.id, data.id, data.mail);
    if (data.kind === "ruecknahme") return sendRuecknahmeMail(context.user.id, data.id, data.mail);
    if (data.kind === "nachfassen") return sendQuoteReminderMail(context.user.id, data.id, data.mail);
    if (data.kind === "angebot") return sendQuoteMail(context.user.id, data.id, data.mail, data.seen);
    return sendBelegMail(context.user.id, data.kind, data.id, data.mail);
  });

/** Vorgeschlagener Termin und, was schon geplant ist */
export const getScheduleDraft = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(plannable)
  .handler(({ data, context }) => {
    nurAngebot(context.user.role, data.kind);
    return scheduleDraft(data);
  });

/** Plant den Versand oder ändert den geplanten; `hour` ist die volle Stunde in Berliner Zeit */
export const planDocumentMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(plannable.extend({ mail: invoiceMailSchema, seen, date: z.iso.date(), hour: z.number().int().min(0).max(23) }))
  .handler(async ({ data: { kind, id, mail, ...time }, context }) => {
    nurAngebot(context.user.role, kind, mail);
    await planMail(context.user.id, { kind, id }, mail, time);
  });

export const cancelPlannedMail = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(plannable.extend({ seen }))
  .handler(async ({ data: { seen: gezeigt, ...doc }, context }) => {
    nurAngebot(context.user.role, doc.kind);
    await cancelScheduledMail(context.user.id, doc, gezeigt);
  });
