import { describe, expect, it } from "vitest";
import { rechneDienstwagen } from "./Dienstwagen.tsx";
import { ergebnisZeilen, geaendert, kostenFehler, kostenForm, leseMonate, monateFehler, monateForm, wegeErgebnis } from "./eingabe.ts";

const wege = [{ monat: 7, km: 20, tage: 18 }];
const fahrtenbuch = { kmWege: 720, kmGesamt: 9_000, tage: [], gesamtkosten: 4_500_00 };

describe("Monate", () => {
  it("zeigt nur Monate im Betrieb und liest volle Kilometer", () => {
    const form = monateForm({ monate: [7, 8], wege });
    expect(form).toEqual([
      { monat: 7, km: "20", tage: "18" },
      { monat: 8, km: "", tage: "" },
    ]);
    expect(geaendert(form, wege)).toBe(false);
    const neu = [{ ...form[0]!, km: "20,9" }, form[1]!];
    expect(leseMonate(neu)[0]).toEqual({ monat: 7, km: 20, tage: 18 });
    expect(geaendert(neu, wege)).toBe(false);
    expect(geaendert([{ ...form[0]!, tage: "17" }, form[1]!], wege)).toBe(true);
  });

  it("meldet Fehler an dem Feld, zu dem sie gehören", () => {
    expect(monateFehler(2026, [{ monat: 6, km: "", tage: "31" }])).toEqual({ km6: "Zu den Tagen fehlt die Strecke.", tage6: "Der Monat hat nur 30 Tage." });
  });
});

describe("Kosten und Ergebnis", () => {
  it("belegt Kosten und Kilometer aus dem Fahrtenbuch vor, ohne eigene Wege darin aus den Tagen", () => {
    expect(kostenForm({ entnahme: null, fahrtenbuch, wege })).toEqual({ gesamtkosten: "4.500,00", kmWege: "720", kmGesamt: "9000" });
    expect(kostenForm({ entnahme: null, fahrtenbuch: null, wege })).toEqual({ gesamtkosten: "", kmWege: "720", kmGesamt: "" });
    expect(kostenForm({ entnahme: { jeMonat: 1, imJahr: 1 }, fahrtenbuch, wege }).gesamtkosten).toBe("");
  });

  it("verlangt Kosten und Kilometer nur ohne 1-%-Regel", () => {
    const leer = { gesamtkosten: "", kmWege: "", kmGesamt: "" };
    expect(kostenFehler(leer, true)).toEqual({ gesamtkosten: null, kmWege: null, kmGesamt: null });
    expect(kostenFehler(leer, false)).toMatchObject({ gesamtkosten: "Trag die Kosten des Jahres ein.", kmGesamt: "Trag die Kilometer des Jahres ein." });
    expect(kostenFehler({ gesamtkosten: "viel", kmWege: "10", kmGesamt: "9" }, false)).toMatchObject({
      gesamtkosten: "Schreib den Betrag wie 6.200,00.",
      kmWege: "Mehr als insgesamt gefahren.",
    });
  });

  it("rechnet erst, wenn alles da ist, und nennt die Wirkung auf den Gewinn", () => {
    const f = { entnahme: null, wege };
    expect(wegeErgebnis(2026, f, { gesamtkosten: "4.500,00", kmWege: "720", kmGesamt: "" })).toBeNull();
    // 4.500 € × 720 ÷ 9.000; Pauschale 18 × 20 × 0,38 €
    const { ergebnis, km } = wegeErgebnis(2026, f, kostenForm({ entnahme: null, fahrtenbuch, wege }))!;
    expect(km).toEqual({ wege: 720, gesamt: 9_000 });
    expect(ergebnis).toMatchObject({ kosten: 360_00, abziehbar: 136_80, nichtAbziehbar: 223_20 });
    expect(ergebnisZeilen(ergebnis).at(-1)).toMatchObject({ label: "Dein Gewinn steigt um", value: "223,20\u00a0€" });
    expect(ergebnisZeilen({ ...ergebnis, entnahmeMinderung: 300_00 }).at(-1)).toMatchObject({ label: "Dein Gewinn sinkt um", value: "76,80\u00a0€" });
  });
});

describe("Rechner für den Dienstwagen", () => {
  const leer = {
    preis: "45.000,00",
    antrieb: "verbrenner",
    anschaffung: "",
    satz: null,
    privat: true,
    km: "20",
    wege: "monat",
    fahrten: "",
    vorher: "",
    entgelt: "",
  } as const;

  it("rechnet 1 % und die Wege, mit 0,03 % oder je Fahrt", () => {
    expect(rechneDienstwagen(leer)?.vorteil).toMatchObject({ privat: 450_00, wege: 270_00, gesamt: 720_00 });
    expect(rechneDienstwagen({ ...leer, wege: "fahrten", fahrten: "8", vorher: "175", entgelt: "100" })?.vorteil).toMatchObject({
      ...{ fahrten: 5, wege: 90_00, nutzungsentgelt: 100_00, gesamt: 440_00 },
    });
  });

  it("nimmt beim Elektroauto Satz und Preisgrenze zum Datum, ohne Datum rechnet er nicht", () => {
    expect(rechneDienstwagen({ ...leer, antrieb: "elektro" })).toBeNull();
    expect(rechneDienstwagen({ ...leer, antrieb: "elektro", anschaffung: "2025-08-01" })).toMatchObject({ rate: 25, vorteil: { privat: 112_00, wege: 67_20 } });
    expect(rechneDienstwagen({ ...leer, antrieb: "elektro", preis: "95.000,00", anschaffung: "2025-06-30" })?.rate).toBe(50);
    expect(rechneDienstwagen({ ...leer, preis: "" })).toBeNull();
  });

  it("schlägt beim Plug-in-Hybrid 0,5 % vor und rechnet mit 1 %, wenn er nicht begünstigt ist", () => {
    const hybrid = { ...leer, antrieb: "hybrid", anschaffung: "2025-03-01" } as const;
    expect(rechneDienstwagen(hybrid)).toMatchObject({ rate: 50, vorteil: { privat: 225_00 } });
    expect(rechneDienstwagen({ ...hybrid, satz: 100 })).toMatchObject({ rate: 100, vorteil: { privat: 450_00, wege: 270_00 } });
  });
});
