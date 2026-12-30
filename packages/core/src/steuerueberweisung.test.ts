import { describe, expect, it } from "vitest";
import {
  offeneVorauszahlungstermine,
  restVorauszahlung,
  steuerAusfuehrung,
  steuerwegArten,
  zahlfenster,
  zweckSondervorauszahlung,
  zweckUmsatzsteuer,
  zweckVorauszahlung,
} from "./steuerueberweisung.ts";

const NUMMER = "198/113/10010";

describe("Verwendungszweck ans Finanzamt", () => {
  it("nennt Steuernummer, Steuerart und Zeitraum", () => {
    expect(zweckUmsatzsteuer(NUMMER, { year: 2026, month: 9 })).toBe("198/113/10010 USt 09/2026");
    expect(zweckUmsatzsteuer(NUMMER, { year: 2026, month: 43 })).toBe("198/113/10010 USt 3. Vj. 2026");
    expect(zweckSondervorauszahlung(NUMMER, 2027)).toBe("198/113/10010 USt-Sondervorauszahlung 2027");
  });

  it("teilt mehrere Steuern in einer Überweisung nach Beträgen auf", () => {
    expect(zweckVorauszahlung("est", NUMMER, "2027-03-10", { steuer: 120_000, soli: 6_600, kist: 10_800 })).toBe(
      "198/113/10010 ESt-Vorauszahlung 1. Vj. 2027 ESt 1.200,00 SolZ 66,00 KiSt 108,00",
    );
    expect(zweckVorauszahlung("est", NUMMER, "2027-12-10", { steuer: 120_000, soli: 0, kist: 0 })).toBe("198/113/10010 ESt-Vorauszahlung 4. Vj. 2027");
    // Gewerbesteuer am 15. des mittleren Monats (§ 19 GewStG), verschoben auf den Montag danach
    expect(zweckVorauszahlung("gewst", "K-77", "2026-08-17", { steuer: 50_000, soli: 0, kist: 0 })).toBe("K-77 GewSt-Vorauszahlung 3. Vj. 2026");
  });
});

describe("Termine der Vorauszahlungen", () => {
  const basis = { art: "est" as const, von: "2026-12-01", bis: "2027-06-30", bundesland: "BY" as const };

  it("nennt die Termine ab dem gewählten Tag, ohne schon bezahlte", () => {
    expect(offeneVorauszahlungstermine({ ...basis, bezahltBis: null })).toEqual(["2026-12-10", "2027-03-10", "2027-06-10"]);
    expect(offeneVorauszahlungstermine({ ...basis, bezahltBis: "2027-01-08" })).toEqual(["2027-03-10", "2027-06-10"]);
  });

  it("ordnet jede Zahlung genau einem Termin zu: bis 30 Tage davor dem nächsten, sonst dem letzten", () => {
    const dezember = zahlfenster("est", "2026-12-10", "BY");
    expect(dezember).toEqual({ ab: "2026-11-10", vor: "2027-02-08" });
    expect(zahlfenster("est", "2027-03-10", "BY").ab).toBe(dezember.vor);
    expect(zahlfenster("gewst", "2026-11-16", "BY")).toEqual({ ab: "2026-10-17", vor: "2027-01-16" });
  });

  it("überweist nach einer Teilzahlung den Rest, nie mehr", () => {
    const betrag = { steuer: 120_000, soli: 6_600, kist: 10_800 };
    expect(restVorauszahlung(betrag, { steuer: 0, soli: 0, kist: 0 })).toEqual(betrag);
    expect(restVorauszahlung(betrag, { steuer: 120_000, soli: 0, kist: 0 })).toEqual({ steuer: 0, soli: 6_600, kist: 10_800 });
    // Alles der Einkommensteuer zugeordnet: Was darüber liegt, deckt die anderen
    expect(restVorauszahlung(betrag, { steuer: 126_600, soli: 0, kist: 0 })).toEqual({ steuer: 10_800, soli: 0, kist: 0 });
    for (const zuViel of [137_400, 200_000]) expect(restVorauszahlung(betrag, { steuer: zuViel, soli: 0, kist: 0 })).toEqual({ steuer: 0, soli: 0, kist: 0 });
    expect(zweckVorauszahlung("est", NUMMER, "2027-03-10", { steuer: 0, soli: 6_600, kist: 0 })).toBe("198/113/10010 ESt-Vorauszahlung 1. Vj. 2027 SolZ 66,00");
  });

  it("führt einen Bankarbeitstag vor der Fälligkeit aus, nie vor heute", () => {
    expect(steuerAusfuehrung("2027-03-10", "2027-03-01")).toBe("2027-03-09");
    // Montag: das Geld geht am Freitag davor raus
    expect(steuerAusfuehrung("2027-05-10", "2027-03-01")).toBe("2027-05-07");
    expect(steuerAusfuehrung("2027-03-10", "2027-03-10")).toBe("2027-03-10");
    // Überfällig an einem Samstag: der nächste Bankarbeitstag
    expect(steuerAusfuehrung("2027-03-10", "2027-03-13")).toBe("2027-03-15");
  });
});

it("fragt nur nach Steuern, die eine Firma dieser Rechtsform selbst zahlt", () => {
  expect(steuerwegArten("einzelunternehmen")).toEqual(["ust", "est", "gewst"]);
  expect(steuerwegArten("gmbh")).toEqual(["ust", "kst", "gewst"]);
  expect(steuerwegArten("gbr")).toEqual(["ust", "gewst"]);
});
