import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { env } from "../../../env.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { MailError, MailRejectedError, MailUnresolvedError } from "../errors.ts";
import { graphError } from "../graph/errors.ts";
import { createGraphTransport } from "../graph/send.ts";
import type { MailTransport, OutgoingMail } from "../transport.ts";
import { type Postfach, verwerfeToken, zugriffstoken } from "./postfach-konto.ts";

/* Versand über das verbundene Postfach: bei Google über die Gmail API mit der fertigen Nachricht, bei Microsoft über Graph */

const TIMEOUT_MS = 60_000;

/** Der Anbieter nimmt das Zugriffstoken nicht an, etwa weil der Zugriff gerade entzogen wurde */
class TokenAbgelehnt extends MailError {}

/** Die Nachricht nach RFC 5322; die Gmail API liest die Empfänger aus ihr, auch die Blindkopie, und entfernt deren Zeile */
async function nachricht(mail: OutgoingMail): Promise<Buffer> {
  const node = new MailComposer(mail).compile();
  Object.assign(node, { keepBcc: true });
  return node.build();
}

function gmailFehler(status: number, text: string, address: string): MailError {
  const grund = /"message":\s*"([^"]{1,200})/.exec(text)?.[1];
  const detail = grund ? ` (${grund})` : "";
  if (status === 401) return new TokenAbgelehnt(`Google lehnt die Anmeldung für ${address} ab. Verbinde das Postfach unter Einstellungen › E-Mail neu.`);
  if (status === 403 && /SERVICE_DISABLED|accessNotConfigured/.test(text))
    return new MailError("Die Gmail API ist in deinem Google-Projekt nicht eingeschaltet. Schalte sie dort ein und warte ein paar Minuten.");
  if (status === 403 || status === 429) return new MailError(`Google lässt gerade keine weiteren E-Mails zu. Bitte später erneut versuchen.${detail}`);
  if (status === 413) return new MailError("Die Mail ist für Google zu groß. Verkleinere die Anhänge.");
  if (status >= 500) return new MailUnresolvedError(`Google hat einen Fehler gemeldet (HTTP ${status}).`);
  const meldung = `Google hat die Mail abgelehnt (HTTP ${status})${detail}.`;
  return status === 400 ? new MailRejectedError(meldung) : new MailError(meldung);
}

const gmail = (address: string): MailTransport => ({
  async sendMail(mail) {
    const raw = await nachricht(mail);
    const token = await zugriffstoken("google");
    const url = `${env().MAILPOSTFACH_URL ?? "https://gmail.googleapis.com"}/upload/gmail/v1/users/me/messages/send?uploadType=media`;
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "message/rfc822" },
      body: new Uint8Array(raw),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: unknown) => {
      throw new MailUnresolvedError(`Keine Verbindung zu Google: ${fehlertext(error)}`);
    });
    if (!response.ok) throw gmailFehler(response.status, await response.text().catch(() => ""), address);
  },
});

const outlook = (address: string): MailTransport =>
  createGraphTransport(address, {
    tokenProvider: () => zugriffstoken("microsoft"),
    url: `${env().MAILPOSTFACH_URL ?? "https://graph.microsoft.com"}/v1.0/me/sendMail`,
    fehler: (status, text, mailbox, requestId) => {
      if (status === 401) return new TokenAbgelehnt(`Microsoft lehnt die Anmeldung für ${mailbox} ab. Verbinde das Postfach unter Einstellungen › E-Mail neu.`);
      if (status === 403)
        return new MailError(`Microsoft lässt ${mailbox} so nicht senden. Der Absender muss die Adresse des Postfachs sein oder eine, für die es senden darf.`);
      return graphError(status, text, mailbox, requestId);
    },
  });

export function postfachTransport({ provider, address }: Postfach): MailTransport {
  const transport = provider === "google" ? gmail(address) : outlook(address);
  return {
    async sendMail(mail) {
      try {
        await transport.sendMail(mail);
      } catch (error) {
        if (!(error instanceof TokenAbgelehnt)) throw error;
        // Einmal mit frischem Token: Ist der Zugriff entzogen, sagt es der Anbieter dabei
        verwerfeToken(provider);
        await transport.sendMail(mail);
      }
    },
  };
}
