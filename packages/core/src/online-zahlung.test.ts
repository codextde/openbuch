import { describe, expect, it } from "vitest";
import { onlineHindernis, type OnlineRechnung, onlineZahlbetrag } from "./online-zahlung.ts";
import { ratenStand } from "./ratenzahlung.ts";
import { skontoZahlfristen } from "./skonto.ts";

const rechnung = (felder: Partial<OnlineRechnung> = {}): OnlineRechnung => ({
  kind: "rechnung",
  storniert: false,
  abgetreten: false,
  paymentMethod: "ueberweisung",
  currency: "EUR",
  gross: 119_000,
  offen: 119_000,
  ...felder,
});

describe("Online bezahlen: ob es geht", () => {
  it("geht bei einer offenen Rechnung ab 0,50 €", () => {
    expect(onlineHindernis(rechnung())).toBeNull();
    expect(onlineHindernis(rechnung({ offen: 50 }))).toBeNull();
    expect(onlineHindernis(rechnung({ offen: 49 }))).toBe("zu_klein");
  });

  it.each([
    [{ kind: "storno" }, "keine_rechnung"],
    [{ kind: "korrektur" }, "keine_rechnung"],
    [{ storniert: true, offen: 0 }, "storniert"],
    [{ abgetreten: true }, "abgetreten"],
    [{ paymentMethod: "lastschrift" }, "lastschrift"],
    [{ paymentMethod: "bereits_bezahlt" }, "schon_bezahlt"],
    [{ currency: "USD" }, "waehrung"],
    [{ offen: 0 }, "bezahlt"],
  ] as const)("geht nicht bei %j", (felder, grund) => {
    expect(onlineHindernis(rechnung(felder))).toBe(grund);
  });
});

describe("Online bezahlen: der Betrag", () => {
  const fristen = skontoZahlfristen(
    [
      { days: 7, percent: 300 },
      { days: 14, percent: 200 },
    ],
    "2026-12-01",
    119_000,
    "BY",
  );
  const betrag = (offen: number, heute: string) => onlineZahlbetrag({ offen, gross: 119_000 }, { fristen, raten: null }, heute);

  it("zieht das höchste Skonto ab, dessen Frist noch läuft", () => {
    expect(betrag(119_000, "2026-12-08")).toEqual({ betrag: 115_430, skonto: { abzug: 3_570, bis: "2026-12-08" }, raten: null });
    expect(betrag(119_000, "2026-12-09").skonto).toEqual({ abzug: 2_380, bis: "2026-12-15" });
    expect(betrag(119_000, "2026-12-16")).toEqual({ betrag: 119_000, skonto: null, raten: null });
  });

  it("gibt nach einer Teilzahlung oder Korrektur kein Skonto, nur den Rest", () => {
    expect(betrag(19_000, "2026-12-02")).toEqual({ betrag: 19_000, skonto: null, raten: null });
  });

  it("wahrt die Frist am nächsten Werktag, wenn sie an einem Wochenende endet (§ 193 BGB)", () => {
    const samstag = skontoZahlfristen([{ days: 4, percent: 200 }], "2026-12-01", 10_000, "BY");
    const am = (heute: string) => onlineZahlbetrag({ offen: 10_000, gross: 10_000 }, { fristen: samstag, raten: null }, heute).betrag;
    expect(am("2026-12-07")).toBe(9_800);
    expect(am("2026-12-08")).toBe(10_000);
  });

  it("verlangt bei einer Ratenzahlung die fehlenden Raten, sonst die nächste", () => {
    const plan = { installments: ["2027-01-01", "2027-02-01", "2027-03-01"].map((dueDate) => ({ dueDate, amount: 40_000 })), calledOn: null };
    const rate = (offen: number, heute: string) => onlineZahlbetrag({ offen, gross: 120_000 }, { fristen: [], raten: ratenStand(plan, offen) }, heute);
    expect(rate(120_000, "2026-12-20")).toEqual({ betrag: 40_000, skonto: null, raten: { von: 3, nummern: [1] } });
    expect(rate(120_000, "2027-02-02")).toEqual({ betrag: 80_000, skonto: null, raten: { von: 3, nummern: [1, 2] } });
    expect(rate(30, "2027-04-01")).toEqual({ betrag: 30, skonto: null, raten: null });
  });
});
