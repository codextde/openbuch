import { MailError, MailRejectedError, MailUnresolvedError } from "../errors.ts";

/** Kennungen von nodemailer und Node, wenn die Verbindung zum Mailserver oder die Anmeldung scheitert */
const VERBINDUNG = new Set(
  "ECONNECTION ETIMEDOUT ESOCKET EDNS ETLS EAUTH ENOAUTH EOAUTH2 EPROTOCOL ECONNREFUSED ECONNRESET ENOTFOUND EAI_AGAIN EHOSTUNREACH ENETUNREACH".split(" "),
);
/** Schritte vor dem Empfänger und dem Inhalt (RFC 5321, 3.1 bis 3.3) */
const VOR_DER_NACHRICHT = /^(CONN|EHLO|HELO|LHLO|STARTTLS|AUTH|MAIL FROM)/;

/**
 * Liegt der Fehler am eigenen Postfach, trifft er jede Nachricht: keine Verbindung, Anmeldung abgelehnt, Dienst gerade nicht
 * da (421). Was der Server zum Empfänger oder zum Inhalt sagt, auch zur Größe (552), gilt nur dieser einen Nachricht.
 */
export function liegtAmZugang(error: unknown): boolean {
  if (error instanceof MailUnresolvedError || error instanceof MailRejectedError || !(error instanceof Error)) return false;
  // Microsoft 365 und Google: Was weder abgelehnt noch ungeklärt ist, betrifft Anmeldung, Rechte oder Auslastung
  if (error instanceof MailError) return true;
  const [code, antwort, schritt] = ["code", "responseCode", "command"].map((feld) => String(Reflect.get(error, feld) ?? "")) as [string, string, string];
  if (antwort === "421") return true;
  if (code === "EMESSAGE" || antwort === "552") return false;
  return VERBINDUNG.has(code) || VOR_DER_NACHRICHT.test(schritt);
}
