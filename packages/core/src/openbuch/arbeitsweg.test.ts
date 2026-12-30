import { describe, expect, it } from "vitest";
import { einzelunternehmenHinzurechnungen } from "../ertragsteuer-konten.ts";
import { privateUseMonth, type CarPrivateUse } from "../private-use.ts";
import { arbeitsweg, arbeitswegBuchung, arbeitswegFehler, type ArbeitswegMonat, wegeKilometer } from "./arbeitsweg.ts";

const verbrenner = (listPrice: number): CarPrivateUse => ({ listPrice, drive: "verbrenner", rate: 100 as CarPrivateUse["rate"], vat: true });
/** `tage` auf zwölf Monate verteilt, der Rest im Dezember */
const jahr = (km: number, tage: number): ArbeitswegMonat[] =>
  Array.from({ length: 12 }, (_, i) => ({ monat: i + 1, km, tage: Math.floor(tage / 12) + (i === 11 ? tage % 12 : 0) }));
const listenpreis = (use: CarPrivateUse, gesamtkosten: number | null = null) => {
  const entnahmeJeMonat = privateUseMonth(use).withdrawal;
  return { art: "listenpreis" as const, entnahmeJeMonat, entnahmeImJahr: entnahmeJeMonat * 12, gesamtkosten };
};

describe("arbeitsweg", () => {
  // BMF v. 18.11.2009, BStBl I S. 1326, Rn. 14, Beispiel 3; die Entfernungspauschale 2009: 0,30 € je Kilometer
  it("rechnet das Beispiel 3 des BMF: 0,03 % für zwölf Monate, abziehbar die Entfernungspauschale", () => {
    expect(arbeitsweg(2009, jahr(30, 178), listenpreis(verbrenner(22_500_00)))).toEqual({
      kosten: 2_430_00,
      pauschale: 1_602_00,
      abziehbar: 1_602_00,
      nichtAbziehbar: 828_00,
      entnahmeMinderung: 0,
    });
  });

  // BMF v. 18.11.2009, Rn. 20, Beispiel 4: Wege 3.460,32 € und Entnahme 4.272 € liegen über den Gesamtkosten von 7.400 €
  it("deckelt Wege und Entnahme zusammen auf die Gesamtkosten, die Entfernungspauschale bleibt", () => {
    const e = arbeitsweg(2009, jahr(27, 200), listenpreis(verbrenner(35_600_00), 7_400_00));
    expect(e).toEqual({ kosten: 3_460_32, pauschale: 1_620_00, abziehbar: 1_620_00, nichtAbziehbar: 1_840_32, entnahmeMinderung: 332_32 });
    // Übrig bleibt genau die Entfernungspauschale
    expect(7_400_00 - (4_272_00 - e.entnahmeMinderung) - e.kosten + e.abziehbar).toBe(1_620_00);
  });

  it("deckelt auch die Wege selbst und nimmt die Entnahme dann ganz heraus", () => {
    const e = arbeitsweg(2009, jahr(27, 200), listenpreis(verbrenner(35_600_00), 3_000_00));
    expect(e).toMatchObject({ kosten: 3_000_00, abziehbar: 1_620_00, entnahmeMinderung: 4_272_00 });
  });

  it("zieht nie mehr ab als die Kosten der Wege", () => {
    // Elektroauto mit einem Viertel: 0,03 % von 10.000 € sind 3 € je Kilometer im Jahr, die Pauschale 2026 wären 200 × 0,38 €
    const use: CarPrivateUse = { listPrice: 40_000_00, drive: "elektro", rate: 25 as CarPrivateUse["rate"], vat: true };
    expect(arbeitsweg(2026, jahr(10, 200), listenpreis(use))).toEqual({
      kosten: 360_00,
      pauschale: 760_00,
      abziehbar: 360_00,
      nichtAbziehbar: 0,
      entnahmeMinderung: 0,
    });
  });

  it("lässt Monate ganz ohne Weg aus und rechnet die Pauschale je Monat mit seiner Strecke", () => {
    const monate = [
      { monat: 1, km: 30, tage: 1 },
      { monat: 2, km: 30, tage: 0 },
      { monat: 3, km: 12, tage: 10 },
    ];
    // 2025: 20 × 0,30 € + 10 × 0,38 € = 9,80 €; 10 × 12 × 0,30 € = 36 €
    expect(arbeitsweg(2025, monate, listenpreis(verbrenner(30_050_00)))).toMatchObject({ kosten: 270_00 + 108_00, pauschale: 9_80 + 36_00 });
  });

  it("nimmt mit dem Fahrtenbuch den Anteil der Kilometer an den Gesamtkosten", () => {
    const monate = jahr(20, 150);
    expect(wegeKilometer(monate)).toBe(6_000);
    expect(arbeitsweg(2026, monate, { art: "kosten", gesamtkosten: 9_100_00, kmWege: 6_000, kmGesamt: 21_000 })).toEqual({
      kosten: 2_600_00,
      pauschale: 1_140_00,
      abziehbar: 1_140_00,
      nichtAbziehbar: 1_460_00,
      entnahmeMinderung: 0,
    });
    expect(arbeitsweg(2026, monate, { art: "kosten", gesamtkosten: 9_100_00, kmWege: 6_000, kmGesamt: 0 }).kosten).toBe(0);
  });
});

describe("arbeitswegFehler", () => {
  it("prüft Strecke und Tage gegen den Kalender", () => {
    expect(arbeitswegFehler(2028, { monat: 2, km: 12, tage: 29 })).toEqual({});
    expect(arbeitswegFehler(2026, { monat: 2, km: 12, tage: 29 })).toEqual({ tage: "Der Monat hat nur 28 Tage." });
    expect(arbeitswegFehler(2026, { monat: 1, km: 0, tage: 3 })).toEqual({ km: "Zu den Tagen fehlt die Strecke." });
    expect(arbeitswegFehler(2026, { monat: 1, km: 1001, tage: 0 })).toEqual({ km: "Höchstens 1.000 Kilometer." });
  });
});

describe("arbeitswegBuchung", () => {
  const e = { kosten: 3_460_32, pauschale: 1_620_00, abziehbar: 1_620_00, nichtAbziehbar: 1_840_32, entnahmeMinderung: 332_32 };

  it.each([
    ["SKR03", ["4678", "4679", "4680", "8924", "1800"]],
    ["SKR04", ["6688", "6689", "6690", "4639", "2100"]],
  ] as const)("%s: nimmt die Kosten der Wege heraus und trennt den abziehbaren Teil", (kontenrahmen, konten) => {
    const zeilen = arbeitswegBuchung(e, kontenrahmen);
    expect(zeilen.map((z) => [z.account, z.debit, z.credit])).toEqual([
      [konten[0], 1_620_00, 0],
      [konten[1], 1_840_32, 0],
      [konten[2], 0, 3_460_32],
      [konten[3], 332_32, 0],
      [konten[4], 0, 332_32],
    ]);
    expect(zeilen.reduce((s, z) => s + z.debit - z.credit, 0)).toBe(0);
  });

  it.each(["SKR03", "SKR04"] as const)("%s: mit Bilanz kommt der nicht abziehbare Teil außerhalb der Bilanz zum Gewinn", (kontenrahmen) => {
    const salden = arbeitswegBuchung(e, kontenrahmen).map((z) => ({ account: z.account, saldo: z.debit - z.credit }));
    expect(einzelunternehmenHinzurechnungen(kontenrahmen, salden)).toEqual({ nichtAbziehbar: 1_840_32, gewerbesteuer: 0 });
  });
});
