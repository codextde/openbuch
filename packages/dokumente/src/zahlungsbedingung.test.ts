import { describe, expect, it } from "vitest";
import { bedingungAufAngebot, bedingungAufRechnung, bedingungBeispiel } from "./zahlungsbedingung.ts";

const bedingung = (extra = {}) => ({ name: "Test", paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }], textDe: "", textEn: "", ...extra });
const rechnung = {
  kind: "rechnung" as const,
  totals: { net: 100_000, tax: 19_000, gross: 119_000, taxes: [] },
  issueDate: "2026-03-02",
  dueDate: "2026-04-01",
  skonto: [{ days: 8, percent: 200 }],
  language: "de" as const,
  currency: "EUR",
};
/** Die Beträge haben ein geschütztes Leerzeichen vor dem € */
const glatt = (text: string | undefined) => text?.replace(/[\u00a0\u202f]/g, " ");

describe("Satz einer Zahlungsbedingung auf der Rechnung", () => {
  it("ohne eigenen Satz gilt der übliche", () => {
    expect(bedingungAufRechnung(rechnung, bedingung())).toBeNull();
    expect(bedingungAufRechnung(rechnung, null)).toBeNull();
  });

  it("setzt Fristen und Beträge ein und lässt die üblichen Skontosätze weg, wenn er sein Skonto selbst nennt", () => {
    const satz = bedingungAufRechnung(rechnung, bedingung({ textDe: "Bis {skonto_faellig} {zu_zahlen}, danach {betrag} bis {faellig}." }));
    expect(glatt(satz?.paymentText)).toBe("Bis 10.03.2026 1.166,20 €, danach 1.190,00 € bis 01.04.2026.");
    expect(satz?.skontoTexts).toEqual([""]);
    expect(bedingungAufRechnung(rechnung, bedingung({ textDe: "Zahlbar in {tage} Tagen." }))).toEqual({ paymentText: "Zahlbar in 30 Tagen." });
  });

  it("nimmt den Satz der Belegsprache und den üblichen, wenn ihm ein Wert fehlt", () => {
    const zwei = bedingung({ textDe: "Zahlbar in {tage} Tagen.", textEn: "Pay within {tage} days." });
    expect(bedingungAufRechnung({ ...rechnung, language: "en" }, zwei)?.paymentText).toBe("Pay within 30 days.");
    // 2 % von 0,20 € ziehen nichts ab, dann gibt es keine Frist zum Einsetzen
    const klein = { ...rechnung, totals: { net: 17, tax: 3, gross: 20, taxes: [] } };
    expect(bedingungAufRechnung(klein, bedingung({ textDe: "Mit Skonto {zu_zahlen}." }))).toBeNull();
  });
});

describe("Zahlungsbedingungen auf Angebot und Auftragsbestätigung", () => {
  it("nennt Ziel und Skonto neutral oder mit dem eigenen Satz, wenn er ohne Rechnung gilt", () => {
    expect(glatt(bedingungAufAngebot(bedingung()))).toBe(
      "Zahlungsbedingungen: Zahlbar innerhalb von 30 Tagen nach Rechnungsdatum. Bei Zahlung innerhalb von 8 Tagen 2 % Skonto.",
    );
    expect(bedingungAufAngebot(bedingung({ skonto: [], textDe: "Zahlbar in {tage} Tagen." }))).toBe("Zahlungsbedingungen: Zahlbar in 30 Tagen.");
    expect(bedingungAufAngebot(bedingung({ skonto: [], textDe: "Zahlbar bis {faellig}." }))).toBe(
      "Zahlungsbedingungen: Zahlbar innerhalb von 30 Tagen nach Rechnungsdatum.",
    );
    expect(bedingungAufAngebot(bedingung({ paymentTermDays: 0, skonto: [] }), "en")).toBe("Payment terms: Payable immediately on receipt of the invoice.");
  });

  it("das Beispiel rechnet mit 1.190 €", () => {
    const { rechnung: satz } = bedingungBeispiel(bedingung({ textDe: "{betrag} bis {faellig}" }), "de", "2026-03-02");
    expect(glatt(satz)).toContain("1.190,00 € bis 01.04.2026");
  });
});
