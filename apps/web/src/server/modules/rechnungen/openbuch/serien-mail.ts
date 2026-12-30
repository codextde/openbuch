import {
  computeInvoice,
  fehlendeWerte,
  fillPlaceholders,
  invoiceRecurrenceDueDate,
  KUNDENLINK_PLATZHALTER,
  ohneZahlungszeile,
  platzhalterListe,
  RECURRING_DUE_DATE_ERROR,
  RECURRING_PLACEHOLDERS,
} from "@haben/core";
import type { z } from "zod";
import { db } from "../../../db/index.ts";
import type { Serienmail } from "../../../db/openbuch/mail.ts";
import { loadPortalSettings, onlineVorgesehen, vorschlagMitKundenlink } from "../../kundenlinks/index.ts";
import { dateienFuerArt, MailError } from "../../mail/index.ts";
import { kontaktMarkenprofil, loadCompany } from "../../stammdaten/index.ts";
import { listDraftAttachments } from "../attachments.ts";
import { vorschauKaeufer } from "../beleg-kaeufer.ts";
import { fillTemplate } from "../beleg-platzhalter.ts";
import { effectivePriceMode } from "../draft-schema.ts";
import { invoiceMailDraft, loadInvoice, sendInvoiceMail } from "../invoice-mail.ts";
import { empfaengerMitQuelle } from "../mail-empfaenger.ts";
import { belegVersand, mailChoices } from "../mail-vorlagen.ts";
import { invoiceValues } from "../mail-werte.ts";
import { RecurringError } from "../recurring-error.ts";
import { recurringPreviewSchema } from "../recurring-preview.ts";
import { rechnungenZurVorlage } from "../recurring-termin.ts";
import { serienmailSchema } from "./serien-mail-schema.ts";

export type { Serienmail };

/*
 * E-Mail einer wiederkehrenden Rechnung: die Standardvorlage, eine benannte oder ein eigener Text an der Vorlage. Niemand sieht sie
 * vor dem Senden, deshalb geht sie nicht hinaus, wenn ein Platzhalter keinen Wert hat; der Lauf meldet es an der Vorlage.
 */

const VORLAGE_FEHLT = "Die gewählte E-Mail-Vorlage gibt es in der Sprache des Kunden nicht (mehr). Wähle an der wiederkehrenden Rechnung eine andere.";

export const fehltMeldung = (namen: readonly string[]) =>
  namen.length === 1
    ? `Für den Platzhalter ${platzhalterListe(namen)} gibt es bei dieser Rechnung keinen Wert.`
    : `Für die Platzhalter ${platzhalterListe(namen)} gibt es bei dieser Rechnung keinen Wert.`;

const OHNE_ZAHLUNGSLINK =
  "Diese Rechnung hat keinen Zahlungslink, etwa weil du den Betrag per Lastschrift einziehst. Die Zeile mit {zahlungslink} entfällt in der E-Mail.";

type Vorlagen = Awaited<ReturnType<typeof invoiceMailDraft>>["templates"];

/** Betreff und Text nach der Wahl an der Vorlage, dazu, welche Platzhalter keinen Wert haben */
async function serientext(templates: Vorlagen, wahl: Serienmail | null, leistung: { from: string; to: string }) {
  const standard = templates[0]!;
  const gewaehlt = wahl?.art === "vorlage" ? templates.find((t) => t.id === wahl.id) : standard;
  if (!gewaehlt) throw new MailError(VORLAGE_FEHLT);
  const roh = wahl?.art === "text" ? wahl : gewaehlt.aus;
  const zeitraum = Object.fromEntries(Object.keys(RECURRING_PLACEHOLDERS).map((name) => [name, fillPlaceholders(`{${name}}`, leistung)]));
  const { werte, language } = standard.aus;
  const kundenlink = (await loadPortalSettings()).active ? KUNDENLINK_PLATZHALTER : "";
  const alle: Record<string, string> = { ...werte, kundenlink, ...(wahl?.art === "text" ? zeitraum : {}) };
  const fuellen = (text: string) => fillTemplate(text, alle);
  const satz = alle.zahlungslink === KUNDENLINK_PLATZHALTER ? "bezahlen" : "rechnung";
  const body = ohneZahlungszeile(roh.body, alle);
  const [text] = await vorschlagMitKundenlink([{ subject: fuellen(roh.subject), body: fuellen(body) }], satz, language);
  return { ...text!, fehlt: fehlendeWerte(roh, alle), ohneZahlungslink: body !== roh.body, templateId: gewaehlt.id };
}

/** Sendet die festgeschriebene Rechnung eines Termins mit den Anhängen aus dem Entwurf und denen der E-Mail-Vorlage */
export async function sendeSerienrechnung(actor: string, invoiceId: string, wahl: Serienmail | null) {
  const { configured, to, templates } = await invoiceMailDraft(invoiceId);
  if (!configured) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet.");
  if (!to) throw new MailError("Der Kunde hat keine E-Mail-Adresse.");
  const { issueDate, serviceFrom, serviceTo } = await loadInvoice(invoiceId);
  const { subject, body, fehlt, templateId } = await serientext(templates, wahl, { from: serviceFrom ?? issueDate, to: serviceTo ?? issueDate });
  if (fehlt.length > 0) throw new MailError(`${fehltMeldung(fehlt)} Sende die Rechnung von Hand und ändere den Text an der Vorlage.`);
  const { kind, language } = templates[0]!.aus;
  const dateien = (await dateienFuerArt(kind, language)).filter((d) => d.templateId === null || d.templateId === templateId);
  return sendInvoiceMail(actor, invoiceId, {
    to,
    subject,
    body,
    attachmentIds: (await listDraftAttachments(invoiceId)).map((a) => a.id),
    dateien: dateien.map(({ id }) => ({ art: "datei", id })),
  });
}

export const serienmailVorschauSchema = recurringPreviewSchema.extend({ mail: serienmailSchema.nullable() });

/** Die E-Mail zur nächsten Rechnung aus dem ungespeicherten Formular; Nummer und Kundenlink entstehen erst am Termin */
export async function serienmailVorschau({ mail, ...vorlage }: z.output<typeof serienmailVorschauSchema>, today: string) {
  const { contactId, nextDate } = vorlage;
  if (!contactId) throw new RecurringError("Wähle zuerst den Kunden.");
  const company = await loadCompany();
  const dueDate = invoiceRecurrenceDueDate(nextDate, vorlage.paymentTermDays, company.bundesland);
  if (!dueDate) throw new RecurringError(RECURRING_DUE_DATE_ERROR);
  const rechnungAm = await rechnungenZurVorlage({ ...vorlage, priceMode: effectivePriceMode(vorlage), format: "zugferd" }, company, today);
  const r = await rechnungAm(nextDate);
  const { gross } = computeInvoice(r.lines, r.priceMode).totals;
  const beleg = {
    ...{ kind: "rechnung" as const, variant: null, documentType: null, factoring: null, currency: "EUR" },
    ...{ issueDate: nextDate, dueDate, gross, language: r.language, skonto: r.skonto, paymentMethod: r.paymentMethod },
    ...{ number: "[Nummer]", title: vorlage.extras?.title ?? null, buyer: await vorschauKaeufer(company, r, false) },
  };
  const versand = await belegVersand({ letterheadProfileId: vorlage.letterheadProfileId ?? (await kontaktMarkenprofil(db, contactId)) });
  const online = await onlineVorgesehen({ ...beleg, contactId, id: NOCH_KEINE });
  const werte = { ...invoiceValues(beleg, gross, company.zahlungslink), ...(online ? { zahlungslink: KUNDENLINK_PLATZHALTER } : {}) };
  const templates = mailChoices(versand, "rechnung", r.language, werte, "");
  const text = await serientext(templates, mail, { from: r.serviceFrom ?? nextDate, to: r.serviceTo ?? nextDate });
  const { to } = await empfaengerMitQuelle({ buyer: beleg.buyer, contactId });
  return {
    to,
    subject: text.subject,
    body: text.body.replaceAll(KUNDENLINK_PLATZHALTER, "[Link ins Kundenportal]"),
    problem: text.fehlt.length > 0 ? `${fehltMeldung(text.fehlt)} So bliebe die E-Mail am Termin liegen.` : null,
    hinweis: text.ohneZahlungslink ? OHNE_ZAHLUNGSLINK : null,
  };
}

/** Die Rechnung gibt es noch nicht: Für sie gilt die Vorgabe zum Bezahlen, keine eigene Wahl */
const NOCH_KEINE = "00000000-0000-0000-0000-000000000000";
