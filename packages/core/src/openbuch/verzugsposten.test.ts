import { describe, expect, it } from "vitest";
import { dunningAmounts } from "../dunning.ts";
import { mahnbetraegeMitSaetzen } from "./basiszins.ts";
import { zahlDerRaten, zinsenJePosten } from "./verzugsposten.ts";

/* Rechnung über 1.190 € mit 5 % Sicherheitseinbehalt: 1.130,50 € fällig am 15.9., 59,50 € am 20.10. */
const RATEN = [
  { vereinbart: "2026-09-15", open: 1_130_50, einbehalt: true },
  { vereinbart: "2026-10-20", open: 59_50, einbehalt: true },
];
const MAHNUNG = { open: 1_190_00, raten: RATEN, date: "2026-10-26", fee: 0, flatFee: false };

describe("Verzugszinsen mit Sicherheitseinbehalt", () => {
  it("zählen für die Rechnung ab dem Verzug, für den Einbehalt nie vor seiner Fälligkeit", () => {
    // Verzug ab 2.10.: 24 Tage auf 1.130,50 € und 6 Tage auf 59,50 € zu 10,52 %
    const erwartet = { interest: 7_82 + 10, interestDays: 24, total: 1_190_00 + 7_92 };
    expect(dunningAmounts({ ...MAHNUNG, dueDate: "2026-10-02", interestRate: 1052 })).toMatchObject(erwartet);
    expect(mahnbetraegeMitSaetzen({ ...MAHNUNG, dueDate: "2026-10-02" }, [{ ab: "2026-07-01", satz: 1052 }])).toMatchObject(erwartet);
  });

  it("teilen sich bei zwei Sätzen, ohne etwas vor dem Verzug zu berechnen", () => {
    const { zinsabschnitte, interest } = mahnbetraegeMitSaetzen({ ...MAHNUNG, dueDate: "2026-10-02" }, [
      { ab: "2026-07-01", satz: 1052 },
      { ab: "2026-10-23", satz: 952 },
    ]);
    // 20 Tage vor und 4 Tage nach dem 23.10., für den Einbehalt 2 und 4
    expect(zinsabschnitte).toMatchObject([
      { von: "2026-10-03", bis: "2026-10-22", betrag: 6_52 + 3 },
      { von: "2026-10-23", bis: "2026-10-26", betrag: 1_18 + 6 },
    ]);
    expect(interest).toBe(6_55 + 1_24);
  });

  it("eine vereinbarte Rate zählt weiter ab ihrem Termin", () => {
    const raten = RATEN.map(({ einbehalt: _, ...rate }) => rate);
    expect(dunningAmounts({ ...MAHNUNG, raten, dueDate: "2026-10-02", interestRate: 1052 })).toMatchObject({ interestDays: 41, interest: 13_36 + 10 });
  });

  it("heißen im Schreiben nicht Raten", () => {
    expect([zahlDerRaten(RATEN), zinsenJePosten(RATEN)]).toEqual([undefined, "je Betrag ab Beginn des Verzugs"]);
    const raten = [{ nr: 1 }, { nr: 2 }] as { einbehalt?: boolean }[];
    expect([zahlDerRaten(raten), zinsenJePosten(raten), zinsenJePosten([{}]), zahlDerRaten(null)]).toEqual([
      2,
      "je Rate ab dem vereinbarten Termin",
      null,
      undefined,
    ]);
  });
});
