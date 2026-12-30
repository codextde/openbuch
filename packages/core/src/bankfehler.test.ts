import { describe, expect, it } from "vitest";
import { bankfehlerCodes, bankfehlerHilfe } from "./bankfehler.ts";

describe("Hilfe zu Fehlern der Bank", () => {
  it.each([
    ["Abruf fehlgeschlagen: PIN ungültig. (9942)", /Anmeldename oder PIN/],
    ["Abruf fehlgeschlagen: PIN ungültig (9942) Ihre PIN ist gesperrt. (9931)", /gesperrt/],
    ["Ihre PIN ist gesperrt. Mit … (9910)", /gesperrt/],
    ["Wechsel des TAN-Verfahrens erforderlich (9957)", /TAN-Verfahren oder TAN-Medium/],
    ["TAN bereits verbraucht (9943)", /TAN war falsch/],
    ["Keine Berechtigung (9370)", /nicht freigegeben/],
    ["Enable Banking: CONSENT_TIME_OUT_EXPIRED", /abgelaufen oder widerrufen/],
    ["WRONG_TRANSACTIONS_PERIOD: Period is invalid", /zurückliegenden Zeitraum/],
    ["ASPSP_RATE_LIMIT_EXCEEDED", /wenige Abrufe/],
    ["Verarbeitung nicht möglich. (9010)", /gerade nicht verarbeiten/],
  ])("erklärt „%s“", (meldung, ursache) => {
    expect(bankfehlerHilfe(meldung)?.ursache).toMatch(ursache);
  });

  it("schweigt, wo die Meldung sich selbst erklärt oder nichts Bekanntes nennt", () => {
    expect(bankfehlerHilfe("Produkt ist nicht registriert (9078) Zeitraum")).toBeNull();
    expect(bankfehlerHilfe("Irgendein Text (4711)")).toBeNull();
    expect(bankfehlerCodes("A (9050) B (9942) C 9999")).toEqual([9050, 9942]);
  });
});
