import { describe, expect, it } from "vitest";
import { lohnBuchung } from "../lohn-buchung.ts";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnDienstwagen, type LohnStammdaten, mitDienstwagen } from "./index.ts";

const ANGESTELLT: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
/** 1 % von 30.000 € = 300 €, 0,03 % × 20 km = 180 € */
const WAGEN: LohnDienstwagen = { listenpreis: 30_000_00, antrieb: "verbrenner", entfernungKm: 20, ab: "2026-01-01", bis: null };

function rechne(stammdaten: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}) {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", stammdaten, ...mehr });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("Dienstwagen bei Beschäftigten mit Sozialversicherung", () => {
  it("ist steuer- und beitragspflichtig wie Gehalt, ausgezahlt wird er nicht (§ 3 Abs. 1 Satz 3 SvEV)", () => {
    const mit = rechne({ ...ANGESTELLT, dienstwagen: WAGEN });
    const alsGehalt = rechne({ ...ANGESTELLT, monatsgehalt: 3480_00 });
    expect(mit).toMatchObject({ brutto: 3480_00, steuerBrutto: 3480_00, svBrutto: 3480_00, sachbezugKfz: 480_00 });
    expect([mit.lohnsteuer, mit.sv.arbeitnehmer, mit.sv.arbeitgeber, mit.netto]).toEqual([
      alsGehalt.lohnsteuer,
      alsGehalt.sv.arbeitnehmer,
      alsGehalt.sv.arbeitgeber,
      alsGehalt.netto,
    ]);
    expect(mit.auszahlung).toBe(alsGehalt.auszahlung - 480_00);
    expect(mit.bestandteile.filter((b) => b.sachbezug).map((b) => b.svPflichtig)).toEqual([true, true]);
  });

  it("zählt zum regelmäßigen Entgelt: 1.800 € und 480 € Wagen liegen über dem Übergangsbereich", () => {
    const imBereich = rechne({ ...ANGESTELLT, monatsgehalt: 1800_00 });
    expect(imBereich.sv.bemessung.arbeitnehmer).not.toBeNull();
    const mit = rechne({ ...ANGESTELLT, monatsgehalt: 1800_00, dienstwagen: WAGEN });
    expect(mit.sv.bemessung.arbeitnehmer).toBeNull();
  });

  it("gehört bei einer Einmalzahlung zum voraussichtlichen Jahresarbeitslohn", () => {
    const jahresstand = {
      svTage: 270,
      arbeitslohn: 9 * 3480_00,
      freibetrag: 0,
      hinzurechnung: 0,
      beitragspflichtig: { kv: 9 * 3480_00, pv: 9 * 3480_00, rvAv: 9 * 3480_00 },
      einmalig: 0,
    };
    const bonus = {
      lohnart: "praemie",
      bezeichnung: "Prämie",
      betrag: 1000_00,
      steuer: "einmalig" as const,
      sv: "einmalig" as const,
      wirkung: "geld" as const,
    };
    const mit = rechne({ ...ANGESTELLT, dienstwagen: WAGEN }, { jahresstand, posten: [bonus] });
    const alsGehalt = rechne({ ...ANGESTELLT, monatsgehalt: 3480_00 }, { jahresstand, posten: [bonus] });
    expect(mit.lohnsteuer).toBe(alsGehalt.lohnsteuer);
    expect(mit.bestandteile.find((b) => b.lohnart === "praemie")?.steuern).toEqual(alsGehalt.bestandteile.find((b) => b.lohnart === "praemie")?.steuern);
  });

  it("nach dem Austritt gibt es zur Nachzahlung keinen Sachbezug mehr", () => {
    const jahresstand = {
      svTage: 270,
      arbeitslohn: 27_000_00,
      freibetrag: 0,
      hinzurechnung: 0,
      beitragspflichtig: { kv: 27_000_00, pv: 27_000_00, rvAv: 27_000_00 },
      einmalig: 0,
    };
    const nachzahlung = {
      lohnart: "nachzahlung",
      bezeichnung: "Nachzahlung",
      betrag: 500_00,
      steuer: "einmalig" as const,
      sv: "einmalig" as const,
      wirkung: "geld" as const,
    };
    const r = rechne({ ...ANGESTELLT, austritt: "2026-09-30", dienstwagen: WAGEN }, { jahresstand, posten: [nachzahlung] });
    expect(r).toMatchObject({ brutto: 500_00, sachbezugKfz: 0 });
  });

  it("wird als Sachzuwendung an Arbeitnehmer gebucht, der Erlös mit Umsatzsteuer", () => {
    const r = rechne({ ...ANGESTELLT, dienstwagen: WAGEN });
    const b = lohnBuchung({ ...r, art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 }, "SKR04", "gmbh", {
      sachbezugKfz: r.sachbezugKfz,
      fahrtkostenzuschuss: 0,
      kleinunternehmer: false,
    });
    if (!b.ok) throw new Error(b.meldung);
    expect(b.lines.slice(0, 2).map((l) => [l.account, l.debit])).toEqual([
      ["6020", 3000_00],
      ["6072", 480_00],
    ]);
    // 480 € × 19/119 = 76,64 €
    expect(b.lines.filter((l) => l.taxCode).map((l) => [l.account, l.credit, l.taxCode])).toEqual([
      ["4947", 403_36, "USt19"],
      ["3806", 76_64, "USt19"],
    ]);
    expect(b.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("mitDienstwagen lässt Monate ohne Überlassung, wie sie sind", () => {
    const r = { monatlich: 100_00, imJahr: 0, steuerMonatlich: 100_00 };
    expect(mitDienstwagen(r, { dienstwagen: WAGEN }, 2025, 12)).toBe(r);
    expect(mitDienstwagen(undefined, { dienstwagen: WAGEN }, 2026, 1)).toEqual({ monatlich: 480_00, imJahr: 0, steuerMonatlich: 480_00 });
  });
});
