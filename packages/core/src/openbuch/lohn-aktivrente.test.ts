import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, steuerfreieBezuege } from "../lohnabrechnung/index.ts";
import type { Lohnposten } from "../lohnarten.ts";
import { lohnsteuerbescheinigung, type LstbAbrechnung } from "../lohnsteuerbescheinigung.ts";
import { aktivrenteAus } from "./lohn-aktivrente.ts";
import { versicherungImMonat } from "./lohn-versicherung.ts";

/** Regelaltersgrenze am 14.4.2024 */
const GEBOREN = "1958-04-15";
const versicherung = versicherungImMonat(
  { art: "beschaeftigt", gruppe: "", rente: { art: "altersvollrente", verzichtAb: null }, versorgungswerk: null, geburtsdatum: GEBOREN },
  2026,
  12,
)!;
const KARL: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 2500_00,
  eintritt: "2020-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: null, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: false },
  versicherung,
};
function rechne(s: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}) {
  const r = lohnabrechnung({ jahr: 2026, monat: 12, stammdaten: s, bundesland: "NW", geburtsdatum: GEBOREN, ...mehr });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const weihnachtsgeld = (betrag: number): Partial<LohnabrechnungEingabe> => ({
  posten: [{ lohnart: "weihnachtsgeld", bezeichnung: "Weihnachtsgeld", betrag, steuer: "einmalig", sv: "einmalig", wirkung: "geld" } satisfies Lohnposten],
  jahresstand: {
    svTage: 330,
    arbeitslohn: 0,
    freibetrag: 0,
    hinzurechnung: 0,
    beitragspflichtig: { kv: 16500_00, pv: 16500_00, rvAv: 16500_00 },
    einmalig: 0,
  },
});

describe("Aktivrente", () => {
  it("stellt bis zu 2.000 € frei, Beiträge fallen aus dem ganzen Lohn an (FAQ des BMF I 9, Beispiel 2)", () => {
    const r = rechne(KARL);
    expect(r).toMatchObject({ brutto: 2500_00, steuerBrutto: 500_00, svBrutto: 2500_00, pauschalBrutto: 0, lohnsteuer: 0 });
    expect(r.sv.kv.an).toBe(175_00);
    expect([aktivrenteAus(r.bestandteile), steuerfreieBezuege(r.bestandteile)]).toEqual([2000_00, 2000_00]);
    expect(r.hinweise.join(" ")).toContain("Aktivrente: 2.000,00\u00a0€ sind steuerfrei");
  });

  it("nimmt Einmaliges nur bis zum Rest desselben Monats (FAQ II 6)", () => {
    // 1.500 € im Monat und 800 € im Dezember: 500 € davon sind steuerfrei, 300 € steuerpflichtig
    const r = rechne({ ...KARL, monatsgehalt: 1500_00 }, weihnachtsgeld(800_00));
    expect(r.steuerBrutto).toBe(300_00);
    expect(r.bestandteile.map((b) => b.aktivrente)).toEqual([1500_00, 500_00]);
  });

  it("gilt ab dem Monat nach der Regelaltersgrenze und ab 2026, auch ohne Rente", () => {
    const ohneRente = { ...KARL, versicherung: { personengruppe: "101", kv: "voll", rv: "voll", av: "arbeitgeber" } as const };
    const im = (jahr: number, monat: number, geburtsdatum: string) => aktivrenteAus(rechne(ohneRente, { jahr, monat, geburtsdatum }).bestandteile);
    // Geboren am 1.2.1961: erreicht am 31.7.2027
    expect([im(2027, 7, "1961-02-01"), im(2027, 8, "1961-02-01")]).toEqual([0, 2000_00]);
  });

  it("lässt Einmaliges im Jahr, in dem die Grenze erreicht wird, steuerpflichtig und sagt warum", () => {
    // Geboren am 15.5.1960: erreicht am 14.9.2026
    const r = rechne({ ...KARL, monatsgehalt: 1500_00 }, { ...weihnachtsgeld(800_00), geburtsdatum: "1960-05-15" });
    expect(r.steuerBrutto).toBe(800_00);
    expect(r.hinweise.join(" ")).toContain("Regelaltersgrenze erst in diesem Jahr");
  });

  it("verlangt in Klasse VI und für den ganzen Monat des Eintritts eine Bestätigung", () => {
    const sechs = rechne({ ...KARL, steuerklasse: 6 });
    expect(sechs.steuerBrutto).toBe(2500_00);
    expect(sechs.hinweise.join(" ")).toContain("Steuerklasse VI");
    expect(rechne({ ...KARL, steuerklasse: 6, aktivrenteBestaetigt: true }).steuerBrutto).toBe(500_00);
    // Eintritt am 16.11.: 15 Tage, 1.000 € frei; mit Bestätigung 2.000 €
    const neu = { ...KARL, monatsgehalt: 6000_00, eintritt: "2026-11-16" };
    expect(rechne(neu, { monat: 11 }).steuerBrutto).toBe(2000_00);
    expect(rechne({ ...neu, aktivrenteBestaetigt: true }, { monat: 11 }).steuerBrutto).toBe(1000_00);
    // Austritt am 15.: anteilig, auch mit Bestätigung
    expect(rechne({ ...KARL, monatsgehalt: 6200_00, austritt: "2026-12-15", aktivrenteBestaetigt: true }).steuerBrutto).toBe(2000_00);
  });

  it("gibt es nicht im Minijob und nicht mit pauschaler Steuer", () => {
    const minijob: LohnStammdaten = { ...KARL, art: "minijob", monatsgehalt: 500_00, minijob: { rvBefreit: true, pauschsteuer: false } };
    expect(rechne(minijob).steuerBrutto).toBe(500_00);
  });

  it("bescheinigt sie in Zeile 16c und die Beiträge nur im Verhältnis zum steuerpflichtigen Lohn", () => {
    // 3.000 € im Monat: 24.000 € steuerfrei, 12.000 € steuerpflichtig (Zahlen aus FAQ II 12)
    const s: LohnStammdaten = { ...KARL, monatsgehalt: 3000_00, kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false } };
    const r = rechne(s);
    const abrechnungen: LstbAbrechnung[] = Array.from({ length: 12 }, (_, i) => ({
      monat: i + 1,
      zahltag: `2026-${String(i + 1).padStart(2, "0")}-28`,
      stammdaten: s,
      ...{ steuerBrutto: r.steuerBrutto, svBrutto: r.svBrutto, aktivrente: aktivrenteAus(r.bestandteile) },
      ...{ lohnsteuer: r.lohnsteuer, soli: r.soli, kirchensteuer: r.kirchensteuer, sv: r.sv },
    }));
    const b = lohnsteuerbescheinigung({ jahr: 2026, eintritt: s.eintritt, austritt: null, abrechnungen, entwuerfe: [], heute: "2027-01-05" });
    if (b.status !== "bereit") throw new Error(b.meldung);
    expect(b.werte).toMatchObject({ bruttoarbeitslohn: 12000_00, aktivrente: 24000_00 });
    // Der Anteil des Betriebs für versicherungsfreie Rentner steht nicht in Zeile 22a
    expect([b.werte.rvArbeitgeber, b.werte.rvArbeitnehmer, b.werte.avArbeitnehmer]).toEqual([0, 0, 0]);
    // 3.000 € × (7,0 % + 1,45 %) × 12 / 3
    expect(b.werte.kvArbeitnehmer).toBe(1014_00);
    expect(b.werte.pvArbeitnehmer).toBe(216_00);
  });
});
