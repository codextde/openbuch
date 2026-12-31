import { describe, expect, it } from "vitest";
import { flickercode, flickercodeImText } from "./flickercode.ts";

/*
 * Erwartete Bytes aus der Spezifikation (HHD_UC V1.4, C.4.1, und Belegungsrichtlinien V1.4) und aus den öffentlichen Prüfwerten von
 * hbci4java: https://github.com/hbci4j/hbci4java/blob/master/src/test/java/org/kapott/hbci4java/secmech/FlickerTest.java
 */
describe("Flickercode für chipTAN optisch", () => {
  it.each([
    ["Konto und Betrag", "039870110490631098765432100812345678041,00", "1784011049063F059876543210041234567844312C303019"],
    ["Beispiel der Belegungsrichtlinien", "0248A0120452019980812345678", "0D85012045201998041234567855"],
    ["Buchstaben im Datenelement", "0248A01204520199808123F5678", "118501204520199848313233463536373875"],
    ["Zehner im Betrag", "039870110418751012345678900812030000040,20", "1784011041875F051234567890041203000044302C323015"],
    [
      "Länge der Datenelemente mit drei Stellen (IBAN)",
      "044880120932160022DE125001051706484898900041,00",
      "23840120932160564445313235303031303531373036343834383938393044312C303005",
    ],
    ["HHD 1.3.2 ohne Steuerbyte", "2908881904551000000039990515,00", "1204881904550500000039991531352C30308A"],
  ])("%s", (_, code, bytes) => {
    expect(flickercode(code)).toBe(bytes);
  });

  it("HHD 1.3 im Text der Anfrage: Code und Text werden getrennt", () => {
    expect(flickercodeImText("CHLGUC 002624088715131306389726041,00CHLGTEXT0244 Sie haben eine Überweisung erfasst.")).toEqual({
      code: "0F04871513130338972614312C30303B",
      text: "Sie haben eine Überweisung erfasst.",
    });
    expect(flickercodeImText("Bitte die TAN eingeben.")).toEqual({ code: null, text: "Bitte die TAN eingeben." });
  });

  it("alles andere ist kein Flickercode: nichts, ein Bild für photoTAN, falsche Längen", () => {
    expect(flickercode(undefined)).toBeNull();
    expect(flickercode("")).toBeNull();
    expect(flickercode("\u0000\u0009image/png\u0000\u0004abcd")).toBeNull();
    expect(flickercode("0258A0120452019980812345678")).toBeNull();
    expect(flickercode("0248A0120452019989912345678")).toBeNull();
  });
});
