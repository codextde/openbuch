import { MailRejectedError } from "./errors.ts";

/**
 * Ob der Mailserver die Adresse oder die Nachricht endgültig ablehnt (RFC 5321, 4.2.1: 5xx auf RCPT TO oder DATA). Ein zweiter
 * Versuch bringt dann nichts. Eine abgelehnte Anmeldung liegt am eigenen Zugang und zählt nicht dazu.
 */
export function endgueltigAbgelehnt(error: unknown): boolean {
  if (error instanceof MailRejectedError) return true;
  if (!(error instanceof Error)) return false;
  return Number(Reflect.get(error, "responseCode")) >= 500 && ["RCPT TO", "DATA"].includes(String(Reflect.get(error, "command")));
}
