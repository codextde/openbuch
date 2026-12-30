import { describe, expect, it } from "vitest";
import { ohneSteuersatz } from "./-beleg-ohne-satz.ts";
import { aenderePosition, neuePosition } from "./-beleg-positionen.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

const daten = (kleinunternehmer = true, document = {}, aenderungen: { date: string; value: boolean }[] = []) =>
  ({ kleinunternehmer, kleinunternehmerStand: { aktuell: kleinunternehmer, aenderungen }, document }) as unknown as Detail;
const position = (category: string, taxRate = 1900) => aenderePosition({ ...neuePosition([], taxRate), category } as never, { betrag: "119,00" }, "brutto");
const formular = (felder: object = {}) =>
  ({
    basis: "brutto",
    reverseCharge: null,
    documentDate: "2026-06-10",
    positionen: [position("buero")],
    zusatzSaetze: [],
    error: () => null,
    ...felder,
  }) as unknown as DocumentFormState;

describe("Beleg ohne Steuersatz", () => {
  it("gilt für Kleinunternehmer bei Bruttobeträgen", () => {
    expect(ohneSteuersatz(formular(), daten())).toBe(true);
    expect(ohneSteuersatz(formular(), daten(false))).toBe(false);
    // Vor dem Wechsel zum Kleinunternehmer mit Vorsteuer gebucht
    expect(ohneSteuersatz(formular(), daten(true, { lockedAt: new Date(), vorsteuerAbzug: true }))).toBe(false);
  });

  it("richtet sich nach einem Wechsel nach dem Tag der Leistung", () => {
    const wechsel = [
      { date: "2025-01-02", value: false },
      { date: "2026-01-10", value: true },
    ];
    expect(ohneSteuersatz(formular({ documentDate: "2025-12-10" }), daten(true, {}, wechsel))).toBe(false);
    expect(ohneSteuersatz(formular(), daten(true, {}, wechsel))).toBe(true);
  });

  it.each([
    ["§ 13b und Erwerb", { reverseCharge: "eu" }],
    ["Nettobeträge", { basis: "netto" }],
    ["Gegenstände mit Nettogrenze", { positionen: [position("buero"), position("hardware")] }],
    ["Anlagegüter", { positionen: [position("anlage")] }],
    ["einen eigenen Satz", { positionen: [position("buero", 1330)] }],
    ["einen Satz auf dem Beleg ohne Position", { zusatzSaetze: [700] }],
    ["einen Fehler an der Steuer", { error: (id: string) => (id === "steuer-1900" ? "Prüfen" : null) }],
  ])("behält ihn für %s", (_, felder) => {
    expect(ohneSteuersatz(formular(felder), daten())).toBe(false);
  });
});
