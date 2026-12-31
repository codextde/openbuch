import { expect, it } from "vitest";
import { zmPortaldatei } from "./zm-portaldatei.ts";

it("ZM für den Import im Portal: Version, Kopfzeile, Land getrennt von der Nummer, volle Euro mit Vorzeichen", () => {
  expect(
    zmPortaldatei([
      { ustId: "ESA12345678", art: "L", betrag: 104_799 },
      { ustId: "ATU12345678", art: "S", betrag: -250_099 },
    ]),
  ).toBe("#v1.1\r\nLaenderkennzeichen,USt-IdNr.,Betrag(EUR),Art der Leistung\r\nES,A12345678,1047,L\r\nAT,U12345678,-2500,S\r\n");
});
