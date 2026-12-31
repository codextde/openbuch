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
 * eine. Auch ein freigegebener Absender lässt sich fälschen: Deshalb steht in der Antwort nichts aus der Mail, weder ihr Betreff noch
 * ein Dateiname. Sonst verschickte OpenBuch fremden Text unter dem Namen der Firma an Unbeteiligte.
 */

/** Hält zwei Automaten, die einander antworten, und eine Flut gefälschter Mails klein */
const JE_ABSENDER_UND_TAG = 3;
const JE_TAG = 20;

/** Was aus der Mail wurde (processMessage in inbox.ts) */
interface Ergebnis {
  /** Etwas wurde kein Beleg, von Signaturen, Terminen und Visitenkarten abgesehen */
  unbrauchbar: boolean;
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

function text({ documents, duplicates }: Ergebnis, firma: string): string {
  return [
    "Guten Tag,",
    `aus Ihrer E-Mail konnten wir ${documents + duplicates > 0 ? "nicht alle Dateien" : "keine Datei"} übernehmen.`,
    "Bitte schicken Sie uns Rechnungen als PDF, als E-Rechnung (XRechnung, ZUGFeRD) oder als Bild, ohne Passwort und mit höchstens 20 MB je Datei.",
    ["Viele Grüße", firma].filter(Boolean).join("\n"),
  ].join("\n\n");
}

/** Ob heute noch eine Antwort hinausdarf, an diese Adresse und insgesamt */
async function nochErlaubt(adresse: string): Promise<boolean> {
  const { mailLog: m } = schema;
  const [heute] = await db
    .select({ alle: count(), adresse: sql<number>`count(*) filter (where ${m.recipient} = ${adresse})::int` })
    .from(m)
    .where(and(eq(m.kind, "postfach"), gt(m.createdAt, sql`now() - interval '1 day'`)));
  return heute!.adresse < JE_ABSENDER_UND_TAG && heute!.alle < JE_TAG;
}

/** Kennung der Mail für die Zuordnung im Mailprogramm; nur in der üblichen Form (RFC 5322, 3.6.4), sie steht in der Kopfzeile */
const kennung = (mail: ParsedMail) => (/^<[\w.!#$%&'*+/=?^`{|}~-]{1,200}@[\w.-]{1,200}>$/.test(mail.messageId ?? "") ? mail.messageId! : "");

/** Schreibt dem Absender, dass Dateien nicht ankamen. Scheitert der Versand, hält das den Abruf nicht auf */
export async function rueckmelden(actor: string, settings: InboxSettings, bytes: Buffer, ergebnis: Ergebnis): Promise<void> {
  try {
    if (!ergebnis.unbrauchbar || settings.allowedSenders.length === 0 || !(await postfachZusatz()).rueckmeldung) return;
    const versand = await loadMailSettings();
    if (!versand) return;
    const mail = await simpleParser(bytes);
    const adresse = (mail.from?.value[0]?.address ?? "").trim().toLowerCase();
    // Genau eine Adresse: In Anführungszeichen dürfte vor dem @ auch eine zweite stehen, und die Freigabe sieht nur die Domain
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(adresse)) return;
    if (!senderAllowed(adresse, settings.allowedSenders) || automatisch(mail, adresse)) return;
    if ([settings.username, versand.fromAddress].some((eigene) => eigene.toLowerCase() === adresse)) return;
    if (!(await nochErlaubt(adresse))) return;
    const { name: firma } = await loadCompany();
    await send(actor, {
      kind: "postfach",
      to: adresse,
      subject: "Nicht alle Dateien sind angekommen",
      ...mitSignatur(text(ergebnis, firma), await ladeSignatur(versand, null, firma)),
      antwortAuf: kennung(mail),
    });
  } catch (error) {
    logFailure("Rückmeldung an den Absender", errorCause(error));
  }
}
