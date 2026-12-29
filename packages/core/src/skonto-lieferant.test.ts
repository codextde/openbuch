import { describe, expect, it } from "vitest";
import { parseSkontoTerms } from "./skonto.ts";
import { lieferantenSkonto, skontoAusText, skontoZeile, vermutetesSkonto } from "./skonto-lieferant.ts";

describe("Skonto auf Eingangsrechnungen", () => {
  it("erkennt nur die üblichen Sätze, auf den Cent", () => {
    expect(vermutetesSkonto(116_62, 119_00)).toEqual({ percent: 200, amount: 2_38 });
    expect(vermutetesSkonto(117_22, 119_00)).toBeNull();
    expect(vermutetesSkonto(97_50, 100_00)).toEqual({ percent: 250, amount: 2_50 });
    expect(vermutetesSkonto(116_63, 119_00)).toBeNull();
    expect(vermutetesSkonto(119_00, 119_00)).toBeNull();
    expect(vermutetesSkonto(90_00, 100_00)).toBeNull();
    expect(vermutetesSkonto(-1, 100)).toBeNull();
  });

  it.each([
    ["Zahlbar innerhalb 10 Tagen mit 2 % Skonto, 30 Tage netto.", { percent: 200, days: 10 }],
    ["Bei Zahlung innerhalb von 8 Tagen gewähren wir 3,0% Skonto.", { percent: 300, days: 8 }],
    ["2,5 % Skonto bei Zahlung binnen\n14 Kalendertagen", { percent: 250, days: 14 }],
    ["Zahlungsziel: 30 Tage ohne Abzug, 14 Tage 2 Prozent Skonto", { percent: 200, days: 14 }],
  ])("liest „%s“", (text, erwartet) => {
    expect(skontoAusText(text)).toEqual(erwartet);
  });

  it.each([
    "Zahlbar sofort ohne Abzug.",
    "Skonto wird nicht gewährt. Umsatzsteuer 19 %",
    "3 % Skonto innerhalb von 7 Tagen. Alles Weitere entnimmst du bitte den allgemeinen Bedingungen auf der Rückseite, die wir dir gern auch als Datei schicken. 2 % Skonto innerhalb von 14 Tagen",
  ])("rät nicht bei „%s“", (text) => {
    expect(skontoAusText(text)).toBeNull();
  });

  it("schreibt die Stufe wie die E-Rechnung, mit und ohne Grundwert", () => {
    for (const stufe of [
      { days: 10, percent: 200 },
      { days: 7, percent: 225, base: 1_000_05 },
    ])
      expect(parseSkontoTerms(skontoZeile(stufe))).toEqual([stufe]);
  });

  it("rechnet Frist und Zahlbetrag, am Wochenende bis zum nächsten Werktag", () => {
    // 3.10.2026 ist ein Samstag und Feiertag
    expect(lieferantenSkonto([{ days: 10, percent: 200, base: 100_00 }], "2026-09-23", 119_00, "BE")).toEqual([
      { days: 10, percent: 200, until: "2026-10-03", paidBy: "2026-10-05", amount: 2_00, payable: 117_00 },
    ]);
    expect(lieferantenSkonto([{ days: 10, percent: 200 }], "2026-09-01", 119_00, null)[0]).toMatchObject({ payable: 116_62 });
  });
});
