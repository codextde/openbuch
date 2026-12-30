import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type KategorieWahl, steuerfreieKategorieFehler } from "./KategorieFelder.tsx";
import { OssZahlungFelder } from "./OssZahlungFelder.tsx";

const wahl = (teil: Partial<KategorieWahl> = {}): KategorieWahl => ({ kategorie: "oss_ware", steuersatz: 2000, ...teil });
const felder = (value: KategorieWahl, props = {}) =>
  renderToStaticMarkup(createElement(OssZahlungFelder, { value, buchungstag: "2026-10-02", onChange: () => {}, ...props }));

describe("Zahlung ohne Rechnung mit der Steuer des Ziellands direkt buchen", () => {
  it("fragt zuerst nach dem Land und belegt den Leistungstag mit dem Tag der Zahlung vor", () => {
    const html = felder(wahl({ steuersatz: 0 }), { fehler: "Wähle das Land, dessen Umsatzsteuer gilt." });
    expect(html).toContain("Land wählen");
    expect(html).toContain("02.10.2026");
    expect(html).toContain("Wähle das Land, dessen Umsatzsteuer gilt.");
  });

  it("zeigt Land und Satz der Buchung; bei mehreren Umsätzen zählt je Umsatz der Tag der Zahlung", () => {
    const value = wahl({ oss: { land: "FR", leistungstag: "2026-09-29" } });
    expect(felder(value)).toContain("Frankreich");
    expect(felder(value)).toContain("20\u00a0%");
    expect(felder(value, { jeUmsatz: true })).toContain("gilt je Umsatz der Tag der Zahlung");
    expect(felder(value, { jeUmsatz: true })).not.toContain("29.09.2026");
  });

  it("nennt fehlende Angaben, einen fremden Satz und ein Datum weit nach der Zahlung", () => {
    const fehler = (value: KategorieWahl) => steuerfreieKategorieFehler(value, 12_000, "2026-10-02").befreiung;
    expect(fehler(wahl())).toContain("Wähle das Land");
    expect(fehler(wahl({ oss: { land: "NL", leistungstag: "2026-09-29" } }))).toContain("20 % gab es in Niederlande");
    expect(fehler(wahl({ oss: { land: "FR", leistungstag: "2062-09-29" } }))).toContain("zu weit nach der Zahlung");
    expect(fehler(wahl({ oss: { land: "FR", leistungstag: "2026-09-29" } }))).toBeNull();
  });
});
