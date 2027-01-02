import {
  addDays,
  DUNNING_LEVELS,
  type DunningLevel,
  formatEuro,
  kalenderjahr,
  mailAnrede,
  MAIL_LANGUAGES,
  MAIL_TEMPLATE_KINDS,
  type MailLanguage,
  type MailTemplateKind,
} from "@haben/core";
import { type Buyer, invoiceKindTitle, type Language, texts } from "@haben/dokumente";
import { z } from "zod";
import { today } from "../../../today.ts";
import { MailError } from "../../mail/index.ts";
import { heutigerKontaktVon, loadCompany } from "../../stammdaten/index.ts";
import { fillTemplate } from "../beleg-platzhalter.ts";
import { buyerFrom } from "../invoice-document.ts";
import { mailNamen } from "./mail-namen.ts";

/* Vorschau einer E-Mail-Vorlage in den Einstellungen: Name und Anrede des gewählten Kunden, dazu Beispielwerte für den Beleg */

export const mailVorschauSchema = z.object({
  kind: z.enum(Object.keys(MAIL_TEMPLATE_KINDS) as [MailTemplateKind, ...MailTemplateKind[]]),
  language: z.enum(Object.keys(MAIL_LANGUAGES) as [MailLanguage, ...MailLanguage[]]),
  subject: z.string().max(300),
  body: z.string().max(5000),
  contactId: z.uuid().nullable(),
});

const BRUTTO = 119_000;

function art(kind: MailTemplateKind, t: ReturnType<typeof texts>): string {
  const { group } = MAIL_TEMPLATE_KINDS[kind];
  if (group === "angebot" || group === "nachfassen") return t.titles.angebot;
  if (kind === "auftragsbestaetigung") return t.confirmation;
  if (kind === "storno" || kind === "korrektur") return invoiceKindTitle(t, { kind });
  return invoiceKindTitle(t, { kind: "rechnung", variant: kind === "abschlag" || kind === "schluss" ? kind : null });
}

/** Ein Beleg von heute über 1.190,00 € mit 14 Tagen Zahlungsziel; je Art gelten nur die Werte, die sie kennt */
function beispiel(kind: MailTemplateKind, language: Language, heute: string): Record<string, string> {
  const t = texts(language);
  const jahr = kalenderjahr(heute);
  const spaeter = t.date(addDays(heute, 14));
  const stufe = DUNNING_LEVELS[(kind.startsWith("mahnung-") ? Number(kind.slice(-1)) : 1) as DunningLevel].label;
  return {
    art: art(kind, t),
    nummer: `${jahr}-042`,
    datum: t.date(heute),
    angebotsnummer: `${jahr}-017`,
    angebotsdatum: t.date(addDays(heute, -7)),
    lieferdatum: t.date(heute),
    betrag: t.money(BRUTTO),
    faellig: spaeter,
    zahlbar: language === "en" ? `, payable by ${spaeter}` : `, zahlbar bis zum ${spaeter}`,
    zahlungslink: "https://…",
    kundenlink: "https://…",
    gueltig: spaeter,
    frist: spaeter,
    termin: spaeter,
    mahndatum: t.date(heute),
    stufe,
    anzahl: "3",
    rechnungen: ["041", "042", "043"].map((n) => `${art("rechnung", t)} ${jahr}-${n}: ${formatEuro(BRUTTO / 3)}, ${stufe}`).join("\n"),
  };
}

export async function mailVorschau(input: z.output<typeof mailVorschauSchema>, senderName: string) {
  const { kind, language, contactId } = input;
  const contact = contactId ? await heutigerKontaktVon(contactId) : null;
  if (contactId && !contact) throw new MailError("Kontakt nicht gefunden.");
  const buyer: Buyer | null = contact ? buyerFrom(contact) : null;
  const { name } = await loadCompany();
  const muster = { kunde: "Muster GmbH", kundennummer: "10042", ansprechpartner: "", ...mailAnrede(null, language) };
  const werte = {
    ...beispiel(kind, language, today()),
    ...(buyer ? mailNamen(buyer, language) : muster),
    ...{ firma: name, marke: name, absender: senderName.includes("@") ? "" : senderName },
  };
  return { subject: fillTemplate(input.subject, werte), body: fillTemplate(input.body, werte) };
}
