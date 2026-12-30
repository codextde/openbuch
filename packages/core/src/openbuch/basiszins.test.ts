import { describe, expect, it } from "vitest";
import { basiszinsAktuell, mahnbetraegeMitSaetzen, verzugszinssaetze } from "./basiszins.ts";

const EIN_JAHR = { open: 1_000_000, fee: 0, flatFee: false };

describe("verzugszinssaetze", () => {
  it("teilt am 1. Januar und 1. Juli und fasst gleiche Sätze zusammen", () => {
    // 2025-07 und 2026-01 haben denselben Satz, ab Juli 2026 gilt ein höherer
    expect(verzugszinssaetze({ baseRate: 152 }, "geschaeftskunde", "2025-11-30", "2026-07-20")).toEqual({
      saetze: [
        { ab: "2025-07-01", satz: 1_027 },
        { ab: "2026-07-01", satz: 1_052 },
      ],
      fehlt: null,
    });
    // Der erste Verzugstag ist der Tag danach: Am 30. Juni fällig heißt Zinsen ab 1. Juli
    expect(verzugszinssaetze({ baseRate: 152 }, "verbraucher", "2026-06-30", "2026-07-20").saetze).toEqual([{ ab: "2026-07-01", satz: 652 }]);
  });

  it("hält an, wenn der eingetragene Satz nicht für das laufende Halbjahr bestätigt ist", () => {
    const veraltet = { baseRate: 127, baseRateSince: "2026-01" };
    expect(basiszinsAktuell(veraltet, "2026-06-30")).toBe(true);
    expect(basiszinsAktuell(veraltet, "2026-07-01")).toBe(false);
    expect(verzugszinssaetze(veraltet, "geschaeftskunde", "2026-06-01", "2026-07-01")).toEqual({ saetze: [], fehlt: expect.stringContaining("ab 01.07.2026") });
    // Was OpenBuch noch nicht kennt, gilt nach dem Abruf oder wenn es jemand in diesem Halbjahr eingetragen hat
    expect(basiszinsAktuell({ baseRate: 177 }, "2027-07-04")).toBe(false);
    expect(basiszinsAktuell({ baseRate: 177, baseRateSince: "2027-07" }, "2027-07-04")).toBe(true);
    expect(basiszinsAktuell({ baseRate: 177, baseRates: { "2027-07": 177 } }, "2027-07-04")).toBe(true);
  });

  it("kennt den Satz ab 1. Januar 2027 von 2,02 %", () => {
    expect(basiszinsAktuell({ baseRate: 152 }, "2027-01-01")).toBe(false);
    expect(verzugszinssaetze({ baseRate: 202 }, "geschaeftskunde", "2026-12-15", "2027-01-04")).toEqual({
      saetze: [
        { ab: "2026-07-01", satz: 1_052 },
        { ab: "2027-01-01", satz: 1_102 },
      ],
      fehlt: null,
    });
  });

  it("nimmt für spätere Halbjahre den gemerkten Satz und hält an, wenn er fehlt", () => {
    const stand = { baseRate: 200, baseRateSince: "2028-01", baseRates: { "2027-07": 177 } };
    expect(verzugszinssaetze(stand, "geschaeftskunde", "2026-12-15", "2028-02-01").saetze.map((s) => s.satz)).toEqual([1_052, 1_102, 1_077, 1_100]);
    expect(verzugszinssaetze({ ...stand, baseRates: {} }, "geschaeftskunde", "2026-12-15", "2028-02-01").fehlt).toContain("ab 01.07.2027");
  });
});

describe("mahnbetraegeMitSaetzen", () => {
  it("rechnet jeden Tag mit dem Satz seines Halbjahrs", () => {
    const saetze = verzugszinssaetze({ baseRate: 152 }, "geschaeftskunde", "2026-05-31", "2026-07-30").saetze;
    const betraege = mahnbetraegeMitSaetzen({ ...EIN_JAHR, dueDate: "2026-05-31", date: "2026-07-30" }, saetze);
    // 30 Tage zu 10,27 % und 30 Tage zu 10,52 %
    expect(betraege).toMatchObject({ interest: 8_441 + 8_647, interestDays: 60, interestRate: 1_052, total: 1_017_088 });
    expect(betraege.zinsabschnitte).toEqual([
      { von: "2026-06-01", bis: "2026-06-30", satz: 1_027, betrag: 8_441 },
      { von: "2026-07-01", bis: "2026-07-30", satz: 1_052, betrag: 8_647 },
    ]);
  });

  it("verzinst jede Rate ab ihrem Termin, auch über den Stichtag", () => {
    const raten = [
      { vereinbart: "2026-06-20", open: 500_000 },
      { vereinbart: "2026-07-20", open: 500_000 },
    ];
    const saetze = verzugszinssaetze({ baseRate: 152 }, "geschaeftskunde", "2026-06-20", "2026-07-30").saetze;
    const { zinsabschnitte } = mahnbetraegeMitSaetzen({ ...EIN_JAHR, raten, dueDate: "2026-06-20", date: "2026-07-30" }, saetze);
    // Bis 30.6. nur die erste Rate mit 10 Tagen; danach sie mit 30 und die zweite mit 10 Tagen
    expect(zinsabschnitte!.map((a) => a.betrag)).toEqual([1_407, 4_323 + 1_441]);
  });

  it("bleibt bei einem Satz wie dunningAmounts und ohne Zinsen bei null", () => {
    const eingabe = { ...EIN_JAHR, dueDate: "2026-07-31", date: "2026-08-31" };
    expect(mahnbetraegeMitSaetzen(eingabe, [{ ab: "2026-07-01", satz: 1_052 }])).toMatchObject({ interest: 8_935, interestDays: 31 });
    expect(mahnbetraegeMitSaetzen(eingabe, [])).toMatchObject({ interest: 0, interestRate: 0, total: 1_000_000 });
  });
});
