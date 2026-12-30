import { gekuerzterDateiname } from "@haben/core";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { type ParsedMail, simpleParser } from "mailparser";
import { db, schema } from "../../../db/index.ts";
import { errorCause, ladeSignatur, loadMailSettings, logFailure, mitSignatur, send } from "../../mail/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { senderAllowed } from "../inbox-absender.ts";
import type { InboxSettings } from "../inbox-einstellungen.ts";
import { postfachZusatz } from "./postfach.ts";

/*
 * Rückmeldung an einen freigegebenen Absender, wenn eine Datei aus seiner Mail kein Beleg werden konnte. Unbekannte bekommen nie
 * eine: Der Absender einer Mail lässt sich fälschen, und OpenBuch schriebe sonst Unbeteiligten.
 */

/** Hält zwei Automaten, die einander antworten, und eine Flut gefälschter Mails klein */
const JE_ABSENDER_UND_TAG = 3;
const DATEIEN_IM_TEXT = 10;

/** Was aus der Mail wurde (processMessage in inbox.ts) */
interface Ergebnis {
  unbrauchbar: readonly string[];
  documents: number;
  duplicates: number;
}

const kopf = (mail: ParsedMail, name: string) => {
  const wert = mail.headers.get(name);
  return (typeof wert === "string" ? wert : "").trim().toLowerCase();
};

/** Von einem Programm verschickt, etwa vom Shop oder als Abwesenheitsnotiz: Eine Antwort läse niemand (RFC 3834, Abschnitt 2) */
function automatisch(mail: ParsedMail, adresse: string): boolean {
  return (
    !["", "no"].includes(kopf(mail, "auto-submitted")) ||
    ["bulk", "list", "junk", "auto_reply"].includes(kopf(mail, "precedence")) ||
    kopf(mail, "x-auto-response-suppress") !== "" ||
    mail.headers.has("list") ||
    /^(?:no-?_?reply|do-?_?not-?_?reply|noreply.*|mailer-daemon|postmaster|bounces?)@/.test(adresse)
  );
}

function text(mail: ParsedMail, { unbrauchbar: dateien, documents, duplicates }: Ergebnis, firma: string): string {
  const betreff = gekuerzterDateiname(mail.subject ?? "", 100);
  const woraus = betreff ? `aus Ihrer E-Mail „${betreff}“` : "aus Ihrer E-Mail";
  const liste = dateien.slice(0, DATEIEN_IM_TEXT).map((name) => `- ${gekuerzterDateiname(name, 100)}`);
  if (dateien.length > DATEIEN_IM_TEXT) liste.push(`- und ${dateien.length - DATEIEN_IM_TEXT} weitere`);
  return [
    "Guten Tag,",
    `${woraus} konnten wir ${dateien.length === 1 ? "diese Datei" : "diese Dateien"} nicht übernehmen:`,
    liste.join("\n"),
    ...(documents + duplicates > 0 ? ["Alles andere ist angekommen."] : []),
    "Bitte schicken Sie uns Rechnungen als PDF, als E-Rechnung (XRechnung, ZUGFeRD) oder als Bild, ohne Passwort und mit höchstens 20 MB je Datei.",
    ["Viele Grüße", firma].filter(Boolean).join("\n"),
  ].join("\n\n");
}

async function heuteSchon(adresse: string): Promise<number> {
  const { mailLog: m } = schema;
  const [zeile] = await db
    .select({ n: count() })
    .from(m)
    .where(and(eq(m.kind, "postfach"), eq(m.recipient, adresse), gt(m.createdAt, sql`now() - interval '1 day'`)));
  return zeile!.n;
}

/** Schreibt dem Absender, welche Dateien nicht ankamen. Scheitert der Versand, hält das den Abruf nicht auf */
export async function rueckmelden(actor: string, settings: InboxSettings, bytes: Buffer, ergebnis: Ergebnis): Promise<void> {
  try {
    if (ergebnis.unbrauchbar.length === 0 || settings.allowedSenders.length === 0 || !(await postfachZusatz()).rueckmeldung) return;
    const versand = await loadMailSettings();
    if (!versand) return;
    const mail = await simpleParser(bytes);
    const adresse = (mail.from?.value[0]?.address ?? "").trim().toLowerCase();
    // Genau eine Adresse: In Anführungszeichen dürfte vor dem @ auch eine zweite stehen, und die Freigabe sieht nur die Domain
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(adresse)) return;
    if (!senderAllowed(adresse, settings.allowedSenders) || automatisch(mail, adresse)) return;
    if ([settings.username, versand.fromAddress].some((eigene) => eigene.toLowerCase() === adresse)) return;
    if ((await heuteSchon(adresse)) >= JE_ABSENDER_UND_TAG) return;
    const { name: firma } = await loadCompany();
    await send(actor, {
      kind: "postfach",
      to: adresse,
      subject: "Nicht alle Dateien sind angekommen",
      ...mitSignatur(text(mail, ergebnis, firma), await ladeSignatur(versand, null, firma)),
      antwortAuf: mail.messageId ?? "",
    });
  } catch (error) {
    logFailure("Rückmeldung an den Absender", errorCause(error));
  }
}
