import type { Language } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { portalCodes } from "../../db/openbuch/kundenportal.ts";
import { generatedPdfAttachment } from "../../erzeugtes-pdf.ts";
import { belegOf, type DocumentLink, GRENZE_FREMDE_ADRESSE, versuchZaehlen } from "../kundenlinks/index.ts";
import { baseUrl, errorCause, loadReminderSettings, logFailure, mitSignatur, send } from "../mail/index.ts";
import { belegVersand, getQuote, pflichtangaben } from "../rechnungen/index.ts";
import { type AngebotDaten, auftrag, auftragSummen, type QuoteAnswer, type QuoteWithdrawal } from "./angebot.ts";
import { ladeBeleg } from "./beleg.ts";
import { rechtstext, rechtstextDatei } from "./rechtstexte.ts";
import { zeitpunkt } from "./zeitpunkt.ts";

/*
 * E-Mails des Kundenportals: Einmalcode, Bestätigung einer Annahme, Empfang eines Widerrufs an den Kunden, Nachricht an den
 * Inhaber. Scheitert eine, gilt die Erklärung trotzdem; der Fehler steht im E-Mail-Protokoll und am Beleg.
 */

export type MailStand = "gesendet" | "fehler" | "keine";

type Anhang = { filename: string; content: Buffer; contentType: string };

interface AnKunden {
  to: string;
  subject: string;
  text: string;
  sprache: Language;
  quoteId?: string;
  anhaenge?: Anhang[];
}

async function anKunden(actor: string, beleg: Parameters<typeof belegVersand>[0], mail: AnKunden): Promise<MailStand> {
  const { settings, company, marke, signatur } = await belegVersand(beleg);
  if (!settings) return "keine";
  const result = await send(actor, {
    kind: "kundenportal",
    to: mail.to,
    ...(marke ? { absender: marke } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.text, signatur, pflichtangaben(company, mail.sprache)),
    ...(mail.anhaenge ? { attachments: mail.anhaenge } : {}),
    ...(mail.quoteId ? { quoteId: mail.quoteId } : {}),
  });
  return result.ok ? "gesendet" : "fehler";
}

async function anInhaber(actor: string, subject: string, text: string): Promise<void> {
  const settings = await loadReminderSettings();
  if (!settings) return;
  await send(actor, { kind: "kundenportal", to: settings.reminderTo, subject, ...mitSignatur(text, { text: "", logo: null }) });
}

/** Eine gescheiterte E-Mail hebt keine Erklärung auf */
async function ohneAbbruch<T>(sonst: T, senden: () => Promise<T>): Promise<T> {
  try {
    return await senden();
  } catch (error) {
    logFailure("Kundenportal", errorCause(error));
    return sonst;
  }
}

const CODE = {
  de: {
    subject: (nummer: string) => `Ihr Code für den Beleg ${nummer}`,
    text: (nummer: string, code: string, minuten: number) =>
      `Guten Tag,\n\nmit diesem Code öffnen Sie den Beleg ${nummer}:\n\n${code}\n\nEr gilt ${minuten} Minuten. Haben Sie ihn nicht angefordert, brauchen Sie nichts zu tun. Geben Sie den Code nicht weiter.`,
  },
  en: {
    subject: (nummer: string) => `Your code for document ${nummer}`,
    text: (nummer: string, code: string, minuten: number) =>
      `Hello,\n\nuse this code to open document ${nummer}:\n\n${code}\n\nIt is valid for ${minuten} minutes. If you did not request it, there is nothing you need to do. Do not share the code.`,
  },
} as const;

/** Der Code steht nur im Text: Den Betreff zeigen Postfächer und das E-Mail-Protokoll offen */
export async function codeSenden(actor: string, link: DocumentLink, to: string, code: string, minuten: number): Promise<void> {
  const beleg = await ladeBeleg(belegOf(link));
  if (!beleg) return;
  const { nummer, sprache } = beleg.ansicht;
  const { subject, text } = CODE[sprache];
  const stand = await anKunden(actor, beleg, { to, subject: subject(nummer), text: text(nummer, code, minuten), sprache });
  if (stand !== "gesendet") await db.delete(portalCodes).where(eq(portalCodes.linkId, link.id));
}

const BESTAETIGUNG = {
  de: {
    subject: (nummer: string) => `Bestätigung: Angebot ${nummer} angenommen`,
    text: (nummer: string, name: string, am: string, summen: string, anlagen: string) =>
      `Guten Tag,\n\nvielen Dank für Ihren Auftrag. ${name} hat das Angebot ${nummer} am ${am} verbindlich angenommen.\n\n${summen}\n\nIm Anhang: ${anlagen}.`,
    angebot: "das Angebot mit der Annahme",
    agb: "die Allgemeinen Geschäftsbedingungen",
    widerruf: "die Widerrufsbelehrung",
    und: " und ",
  },
  en: {
    subject: (nummer: string) => `Confirmation: quote ${nummer} accepted`,
    text: (nummer: string, name: string, am: string, summen: string, anlagen: string) =>
      `Hello,\n\nthank you for your order. ${name} accepted quote ${nummer} as binding on ${am}.\n\n${summen}\n\nAttached: ${anlagen}.`,
    angebot: "the quote with your acceptance",
    agb: "the terms and conditions",
    widerruf: "the withdrawal policy",
    und: " and ",
  },
} as const;

const aufzaehlung = (teile: string[], und: string) => (teile.length > 1 ? `${teile.slice(0, -1).join(", ")}${und}${teile.at(-1)}` : teile.join(""));

/** Bestätigung des Vertrags an den Kunden mit allem, was er aufbewahren muss (§§ 312f, 312i BGB) */
async function bestaetigung(actor: string, data: AngebotDaten, answer: QuoteAnswer): Promise<MailStand> {
  if (!answer.email) return "keine";
  const { quote } = data;
  const t = BESTAETIGUNG[quote.language];
  const firma = quote.seller?.name ?? "";
  const texte = await Promise.all((["termsId", "withdrawalId"] as const).map((feld) => (answer[feld] ? rechtstext(answer[feld]) : null)));
  const dateien = await Promise.all(texte.flatMap((row) => (row ? [rechtstextDatei(row, firma)] : [])));
  const anlagen = [t.angebot, ...(answer.termsId ? [t.agb] : []), ...(answer.withdrawalId ? [t.widerruf] : [])];
  return anKunden(actor, quote, {
    to: answer.email,
    subject: t.subject(quote.number!),
    text: t.text(quote.number!, answer.name, zeitpunkt(answer.createdAt, quote.language), summenText(data, answer, "\n"), aufzaehlung(anlagen, t.und)),
    sprache: quote.language,
    quoteId: quote.id,
    anhaenge: [
      await generatedPdfAttachment(answer.filename!, { pdf: null, pdfSha256: answer.sha256 }),
      ...dateien.map((d) => ({ filename: d.filename, content: Buffer.from(d.bytes), contentType: d.mimeType })),
    ],
  });
}

/** Dieselben Summen wie auf der abgelegten Annahme; bei nur wiederkehrenden Positionen kein Gesamtbetrag von 0 € */
const summenText = (data: AngebotDaten, { choices }: QuoteAnswer, trenner: string) =>
  auftragSummen(data.quote, auftrag(data, choices))
    .map(({ label, betrag }) => `${label}: ${betrag}`)
    .join(trenner);

const linkZumAngebot = (quoteId: string) => `${baseUrl()}/angebote/${quoteId}`;

export async function annahmeMails(actor: string, answer: QuoteAnswer): Promise<MailStand> {
  const data = await getQuote(answer.quoteId);
  if (!data) return "keine";
  const { quote } = data;
  const stand = await ohneAbbruch<MailStand>("fehler", () => bestaetigung(actor, data, answer));
  if (answer.channel === "online") {
    const fehlt =
      stand === "gesendet" ? "" : `\n\nDie Bestätigung an ${answer.email} ging nicht hinaus. Schick sie dem Kunden selbst, die Datei liegt am Angebot.`;
    await ohneAbbruch(undefined, () =>
      anInhaber(
        actor,
        `Angebot ${quote.number} angenommen`,
        `${answer.name} hat das Angebot ${quote.number} für ${quote.buyer?.name ?? "den Kunden"} online angenommen. ${summenText(data, answer, ", ")}.\n\n${linkZumAngebot(quote.id)}${fehlt}`,
      ),
    );
  }
  return stand;
}

export async function ablehnungMail(actor: string, answer: QuoteAnswer): Promise<void> {
  const data = await getQuote(answer.quoteId);
  if (!data) return;
  const grund = answer.reason ? `\n\nGrund: ${answer.reason}` : "";
  await ohneAbbruch(undefined, () =>
    anInhaber(
      actor,
      `Angebot ${data.quote.number} abgelehnt`,
      `${answer.name} hat das Angebot ${data.quote.number} online abgelehnt.${grund}\n\n${linkZumAngebot(data.quote.id)}`,
    ),
  );
}

const WIDERRUF = {
  de: {
    subject: (nummer: string) => `Eingang Ihres Widerrufs zum Angebot ${nummer}`,
    text: (nummer: string, vom: string, name: string, am: string, umfang: string) =>
      `Guten Tag ${name},\n\nIhr Widerruf ist am ${am} bei uns eingegangen.\n\nInhalt Ihrer Erklärung: ${name} widerruft den Vertrag zum Angebot ${nummer}, angenommen am ${vom}${umfang ? `, für diesen Teil: ${umfang}` : ""}.\n\nWir melden uns zum weiteren Ablauf.`,
  },
  en: {
    subject: (nummer: string) => `We received your withdrawal for quote ${nummer}`,
    text: (nummer: string, vom: string, name: string, am: string, umfang: string) =>
      `Hello ${name},\n\nwe received your withdrawal on ${am}.\n\nContent of your declaration: ${name} withdraws from the contract for quote ${nummer}, accepted on ${vom}${umfang ? `, for this part: ${umfang}` : ""}.\n\nWe will contact you about the next steps.`,
  },
} as const;

/** Steht die Adresse weder am Angebot noch an der Annahme, zählt sie gegen eine Tagesgrenze: Das Portal verschickt keine Post an beliebige Leute */
async function adresseErlaubt({ quote, contact }: AngebotDaten, answer: QuoteAnswer, email: string): Promise<boolean> {
  const bekannt = [answer.email, quote.buyer?.email, contact?.email].map((adresse) => adresse?.trim().toLowerCase());
  return bekannt.includes(email.toLowerCase()) || versuchZaehlen(GRENZE_FREMDE_ADRESSE, "alle");
}

/** Empfangsbestätigung mit Inhalt, Datum und Uhrzeit (§ 356a Abs. 4 BGB) und Nachricht an den Inhaber */
export async function widerrufMails(actor: string, data: AngebotDaten, answer: QuoteAnswer, w: QuoteWithdrawal, folge: string): Promise<MailStand> {
  const { quote } = data;
  const t = WIDERRUF[quote.language];
  const am = zeitpunkt(w.createdAt, quote.language);
  const text = t.text(quote.number!, zeitpunkt(answer.createdAt, quote.language), w.name, am, w.scope);
  const stand = await ohneAbbruch<MailStand>("fehler", async () =>
    (await adresseErlaubt(data, answer, w.email))
      ? anKunden(actor, quote, { to: w.email, subject: t.subject(quote.number!), text, sprache: quote.language, quoteId: quote.id })
      : "fehler",
  );
  const fehlt = stand === "gesendet" ? "" : `\n\nDie Empfangsbestätigung an ${w.email} ging nicht hinaus. Bestätige den Eingang selbst, das ist Pflicht.`;
  await ohneAbbruch(undefined, () =>
    anInhaber(
      actor,
      `Widerruf zum Angebot ${quote.number}`,
      `${w.name} (${w.email}) hat am ${zeitpunkt(w.createdAt, "de")} den Vertrag zum Angebot ${quote.number} widerrufen${w.scope ? `, für diesen Teil: ${w.scope}` : ""}.\n\n${folge}\n\n${linkZumAngebot(quote.id)}${fehlt}`,
    ),
  );
  return stand;
}
