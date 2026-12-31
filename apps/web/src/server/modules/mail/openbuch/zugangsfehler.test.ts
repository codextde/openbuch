import { describe, expect, it } from "vitest";
import { MailError, MailRejectedError, MailUnresolvedError } from "../errors.ts";
import { graphError } from "../graph/errors.ts";
import { liegtAmZugang } from "./zugangsfehler.ts";

const smtp = (felder: object) => Object.assign(new Error("x"), felder);

describe("Fehler am eigenen Postfach", () => {
  it.each([
    [{ code: "ECONNREFUSED", syscall: "connect" }],
    [{ code: "EDNS", command: "CONN" }],
    [{ code: "ETLS", command: "STARTTLS" }],
    [{ code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" }],
    [{ code: "EENVELOPE", responseCode: 550, command: "MAIL FROM" }],
    [{ code: "EMESSAGE", responseCode: 421, command: "DATA" }],
  ])("trifft jede Nachricht: %j", (felder) => expect(liegtAmZugang(smtp(felder))).toBe(true));

  it.each([
    [{ code: "EENVELOPE", responseCode: 450, command: "RCPT TO" }],
    [{ code: "EMESSAGE", responseCode: 554, command: "DATA" }],
    [{ code: "EMESSAGE", command: "MAIL FROM" }],
    [{ code: "EENVELOPE", responseCode: 552, command: "MAIL FROM" }],
    [{}],
  ])("trifft nur diese: %j", (felder) => expect(liegtAmZugang(smtp(felder))).toBe(false));

  it("unterscheidet bei Microsoft 365 und Google Anmeldung und Auslastung von der abgelehnten Nachricht", () => {
    for (const status of [401, 403, 404, 429, 503]) expect(liegtAmZugang(graphError(status, "", "a@b.de", null))).toBe(true);
    for (const status of [400, 500]) expect(liegtAmZugang(graphError(status, "", "a@b.de", null))).toBe(false);
    expect([new MailError("x"), new MailRejectedError("x"), new MailUnresolvedError("x")].map(liegtAmZugang)).toEqual([true, false, false]);
  });
});
