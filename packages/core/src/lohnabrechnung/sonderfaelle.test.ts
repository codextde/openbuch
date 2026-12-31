import { describe, expect, it } from "vitest";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { lohnsteuer } from "../lohnsteuer/index.ts";
import { lohnabrechnung } from "./index.ts";
import { beitragsgruppen, personengruppe } from "./gruppen.ts";
import { mehrfachImMonat, type WeitereBeschaeftigung } from "./mehrfach.ts";
import type { Lohnabrechnung, LohnabrechnungEingabe, LohnStammdaten } from "./typen.ts";

/* Minijob nach den ELStAM, pauschale Lohnsteuer von 20 und 25 %, selbst getragene Pauschsteuer, kurzfristig, mehrere Beschäftigungen */

const MINIJOB: LohnStammdaten = {
  art: "minijob",
  monatsgehalt: 603_00,
  eintritt: "2026-01-01",
  austritt: null,
  steuerklasse: 6,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 80, u2: 22 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

const eingabe = (stammdaten: LohnStammdaten, weiteres: Partial<LohnabrechnungEingabe> = {}): LohnabrechnungEingabe => ({
  jahr: 2026,
  monat: 10,
  bundesland: "NW",
  stammdaten,
  ...weiteres,
});

function rechne(e: LohnabrechnungEingabe): Lohnabrechnung {
  const r = lohnabrechnung(e);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("Minijob nach den Steuermerkmalen (§ 40a Abs. 5 mit § 39b EStG)", () => {
  // BMF-Schreiben vom 14.8.2025, Rz 11 und 28: ohne Teilbetrag Kranken- und Pflegeversicherung, ohne den zur
  // Arbeitslosenversicherung; der zur Rentenversicherung nur, solange die Person eigene Beiträge zahlt
  it.each<[string, boolean, 0 | 1]>([
    ["mit eigenem Beitrag zur Rentenversicherung", false, 0],
    ["befreit", true, 1],
  ])("%s", (_, rvBefreit, KRV) => {
    const r = rechne(eingabe({ ...MINIJOB, minijob: { rvBefreit, pauschsteuer: false } }));
    const pap = lohnsteuer(2026, { LZZ: 2, RE4: 603_00, STKL: 6, KRV, ALV: 1, PKV: 1 });
    expect(pap.ok && pap.LSTLZZ).toBe(r.lohnsteuer);
    expect(r.lohnsteuer).toBeGreaterThan(0);
    expect(r).toMatchObject({ steuerBrutto: 603_00, pauschalBrutto: 0, svBrutto: 603_00 });
    expect(r.sv.pauschsteuer).toBe(0);
    expect(r.netto).toBe(603_00 - r.lohnsteuer - r.soli - r.sv.arbeitnehmer);
  });

  it("in Steuerklasse I bleibt bei 603 € keine Lohnsteuer", () => {
    expect(rechne(eingabe({ ...MINIJOB, steuerklasse: 1, minijob: { rvBefreit: false, pauschsteuer: false } })).lohnsteuer).toBe(0);
  });
});

describe("Pauschsteuer, die die Person selbst trägt", () => {
  it("geht nach dem Netto ab, der Lohn bleibt derselbe", () => {
    const r = rechne(eingabe({ ...MINIJOB, pauschsteuerSelbst: true }));
    expect(r.sv.pauschsteuer).toBe(12_06);
    expect(r.netto).toBe(603_00 - 21_71);
    expect(r.auszahlung).toBe(603_00 - 21_71 - 12_06);
    expect(r.bestandteile.at(-1)).toMatchObject({ bezeichnung: "Pauschale Lohnsteuer, selbst getragen", betrag: -12_06, wirkung: "netto" });
  });
});

describe("Kurzfristige Beschäftigung", () => {
  const AUSHILFE: LohnStammdaten = {
    ...MINIJOB,
    monatsgehalt: 1400_00,
    eintritt: "2026-10-01",
    austritt: "2026-10-31",
    steuerklasse: 1,
    minijob: { rvBefreit: false, pauschsteuer: false },
    kurzfristig: { berufsmaessig: "nein", landwirtschaft: false, sofort: false },
  };

  it("nur Umlagen: U2 0,22 % und Insolvenzgeld 0,15 %, U1 erst über vier Wochen", () => {
    const r = rechne(eingabe(AUSHILFE));
    expect(r.sv).toMatchObject({ arbeitnehmer: 0, umlagen: { u1: 11_20, u2: 3_08, insolvenzgeld: 2_10 }, arbeitgeber: 16_38, pauschsteuer: 0 });
    expect(r).toMatchObject({ svBrutto: 1400_00, steuerBrutto: 1400_00, netto: 1400_00 - r.lohnsteuer });
    const kurz = rechne(eingabe({ ...AUSHILFE, eintritt: "2026-10-05", austritt: "2026-10-30" }));
    expect(kurz.sv.umlagen.u1).toBe(0);
  });

  it("Personengruppe 110, Beitragsgruppen 0000", () => {
    expect([personengruppe(AUSHILFE), beitragsgruppen(AUSHILFE)]).toEqual(["110", "0000"]);
  });

  it("25 % pauschal mit Solidaritätszuschlag und Kirchensteuer trägt der Betrieb", () => {
    const e = eingabe(
      { ...AUSHILFE, konfession: "rk", eintritt: "2026-10-05", austritt: "2026-10-16", pauschal: 25 },
      { entgelt: 1000_00, teilmonat: { methode: "arbeitstage", arbeitszeit: [8_00, 8_00, 8_00, 8_00, 8_00, 0, 0] } },
    );
    const r = rechne(e);
    // 25 % von 1.000 € = 250 €, 5,5 % Soli = 13,75 €, 9 % Kirchensteuer in NRW = 22,50 €
    expect(r.bestandteile[0]!.pauschal).toEqual({ satz: 2500, lohnsteuer: 250_00, soli: 13_75, kirchensteuer: 22_50 });
    expect(r).toMatchObject({ lohnsteuer: 0, steuerBrutto: 0, pauschalBrutto: 1000_00, netto: 1000_00, auszahlung: 1000_00 });
    // Vereinfacht für alle zum ermäßigten Satz: 7 % in NRW
    expect(rechne({ ...e, kirchePauschal: "vereinfacht" }).bestandteile[0]!.pauschal).toEqual({
      satz: 2500,
      lohnsteuer: 250_00,
      soli: 13_75,
      kirchensteuer: 17_50,
      vereinfacht: true,
    });
    expect(rechne({ ...e, stammdaten: { ...e.stammdaten, pauschsteuerSelbst: true } }).auszahlung).toBe(1000_00 - 286_25);
    expect(lohnabrechnung({ ...e, entgelt: 1501_00 })).toMatchObject({ ok: false, grund: "ungueltig" });
  });

  it("25 % pauschal: Lohn je Tag und Stunde im Durchschnitt der ganzen Beschäftigung (§ 40a Abs. 1 und 4 EStG)", () => {
    // Do 22.10. bis Mi 11.11.2026: sieben Arbeitstage im Oktober, acht im November
    const s = { ...AUSHILFE, stundenlohn: 18_00, eintritt: "2026-10-22", austritt: "2026-11-11", pauschal: 25 as const };
    const teilmonat = { methode: "arbeitstage" as const, arbeitszeit: [8_00, 8_00, 8_00, 8_00, 8_00, 0, 0] };
    const im = (monat: number, menge: number, weiteres: Partial<LohnabrechnungEingabe> = {}) => {
      const r = lohnposten("stunden", LOHNARTEN.stunden, { betrag: null, menge, satz: null }, 18_00);
      return lohnabrechnung(eingabe(s, { monat, teilmonat, posten: r.ok ? [r.posten] : [], ...weiteres }));
    };
    // Oktober 1.152 € (164,57 € je Tag), November wie vereinbart 1.152 €: 2.304 € in 15 Tagen sind 153,60 €
    expect(im(10, 64_00)).toMatchObject({ ok: false, meldung: expect.stringContaining("153,60") });
    // 1.080 € und 1.152 €: 148,80 € je Tag, obwohl es im Oktober allein 154,29 € wären
    expect(im(10, 60_00)).toMatchObject({ ok: true, pauschalBrutto: 1080_00 });
    // Im November zählt der Oktober, wie er abgerechnet ist
    const oktober = { jahr: 2026, monat: 10, lohn: 1080_00, stunden: 60_00, ueberstunden: 0 };
    expect(im(11, 65_00, { kurzfristigMonate: [oktober] })).toMatchObject({ ok: true });
    expect(im(11, 65_50, { kurzfristigMonate: [oktober] })).toMatchObject({ ok: false, meldung: expect.stringContaining("150,60") });
  });

  it("mit früheren Beschäftigungen über drei Monaten und 70 Arbeitstagen nicht mehr", () => {
    const vorher = [{ von: "2026-05-01", bis: "2026-07-31", arbeitstage: 78 }];
    expect(lohnabrechnung(eingabe(AUSHILFE, { kurzfristigVorher: vorher }))).toMatchObject({ ok: false, grund: "ungueltig" });
  });
});

describe("Mehrere Beschäftigungen", () => {
  const BESCHAEFTIGT: LohnStammdaten = {
    ...MINIJOB,
    art: "beschaeftigt",
    pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
    kv: { art: "gesetzlich", zusatzbeitrag: 0 },
  };
  const mit = (s: LohnStammdaten, weitere: [string, WeitereBeschaeftigung["art"], number][]) => ({
    ...s,
    mehrfach: mehrfachImMonat(
      { entgelt: s.monatsgehalt, eintritt: s.eintritt, austritt: s.austritt },
      weitere.map(([arbeitgeber, art, entgelt]) => ({ arbeitgeber, art, entgelt, von: "2025-01-01", bis: null, arbeitstage: null })),
      2026,
      10,
      603_00,
    )!,
  });

  it("Beispiel 20, Arbeitgeber C: Personengruppe 101, Beitragsgruppen 1101", () => {
    const c = mit({ ...BESCHAEFTIGT, monatsgehalt: 310_00 }, [
      ["A", "haupt", 1200_00],
      ["B", "minijob", 400_00],
    ]);
    expect([personengruppe(c), beitragsgruppen(c)]).toEqual(["101", "1101"]);
    const r = rechne(eingabe(c));
    expect(r.sv.av).toEqual({ an: 0, ag: 0 });
    expect(r.sv.rv.ag).toBeGreaterThan(0);
  });

  it("Beispiel 25 der Geringfügigkeits-Richtlinien: neben einer Hauptbeschäftigung frei in der Krankenversicherung nicht gerechnet", () => {
    const s = { ...BESCHAEFTIGT, monatsgehalt: 300_00, eintritt: "2026-09-01" };
    const weitere = [
      { arbeitgeber: "A", art: "haupt" as const, entgelt: 7000_00, von: "2025-01-01", bis: null, arbeitstage: null, kvFrei: true },
      { arbeitgeber: "B", art: "minijob" as const, entgelt: 300_00, von: "2026-07-01", bis: null, arbeitstage: null },
    ];
    const mitA = (kvFrei: boolean) => {
      const mehrfach = mehrfachImMonat({ entgelt: 300_00, ...s }, [{ ...weitere[0]!, kvFrei }, weitere[1]!], 2026, 10, 603_00)!;
      return lohnabrechnung(eingabe({ ...s, mehrfach }));
    };
    expect(mitA(true)).toMatchObject({ ok: false, meldung: expect.stringContaining("zwei Einzugsstellen") });
    // Nur der eigene Anteil zur Rentenversicherung wären 27,90 €; mit pflichtiger Hauptbeschäftigung kommen Kranken- und Pflegeversicherung dazu
    const pflichtig = mitA(false);
    expect(pflichtig.ok && pflichtig.sv.rv.an).toBe(27_90);
    expect(pflichtig.ok && pflichtig.sv.kv.an).toBeGreaterThan(0);
  });

  it("zusammengerechneter Minijob bleibt nicht als Minijob abrechenbar", () => {
    expect(lohnabrechnung(eingabe(mit({ ...MINIJOB, monatsgehalt: 400_00 }, [["A", "minijob", 280_00]])))).toMatchObject({ ok: false, grund: "ungueltig" });
  });

  it("20 % pauschal nur, wenn der Job allein ein Minijob wäre (§ 40a Abs. 2a EStG)", () => {
    const s = mit({ ...BESCHAEFTIGT, monatsgehalt: 400_00, pauschal: 20 }, [["A", "minijob", 280_00]]);
    const r = rechne(eingabe(s));
    expect(r.bestandteile[0]!.pauschal).toMatchObject({ satz: 2000, lohnsteuer: 80_00, soli: 4_40 });
    expect(r).toMatchObject({ lohnsteuer: 0, steuerBrutto: 0, pauschalBrutto: 400_00 });
    expect(r.sv.kv.ag).toBeGreaterThan(0);
    const { mehrfach: _, ...ohne } = s;
    expect(lohnabrechnung(eingabe(ohne))).toMatchObject({ ok: false, grund: "ungueltig" });
  });
});
