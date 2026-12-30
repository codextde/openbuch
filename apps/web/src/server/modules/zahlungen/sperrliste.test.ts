import { describe, expect, it } from "vitest";
import { sperrenAusCsv } from "./sperrliste.ts";

const A = "DE02120300000000202051";
const B = "DE75512108001245126199";

describe("Sperrliste aus CSV", () => {
  it("liest IBAN und Grund, mit Kopfzeile, Leerzeichen und verschiedenen Trennzeichen", () => {
    expect(sperrenAusCsv(`IBAN;Grund\n${A};Gefälschte Rechnung\n"DE75 5121 0800 1245 1261 99";"Fake-Shop"\n`)).toEqual({
      eintraege: [
        { iban: A, grund: "Gefälschte Rechnung" },
        { iban: B, grund: "Fake-Shop" },
      ],
      ungueltig: 0,
    });
    expect(sperrenAusCsv(`2026-12-01,${A},Meldung`).eintraege).toEqual([{ iban: A, grund: "2026-12-01, Meldung" }]);
  });

  it("zählt Zeilen ohne gültige IBAN und nimmt jede IBAN einmal", () => {
    const { eintraege, ungueltig } = sperrenAusCsv(`${A}\nDE00123456789\n\n${A};noch einmal`);
    expect(eintraege).toEqual([{ iban: A, grund: "noch einmal" }]);
    expect(ungueltig).toBe(1);
  });
});
