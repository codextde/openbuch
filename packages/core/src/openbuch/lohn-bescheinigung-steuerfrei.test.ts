import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, steuerfreiMitBeitraegen } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { lohnsteuerbescheinigung, type LstbAbrechnung } from "../lohnsteuerbescheinigung.ts";
import { type LohnVorsorge, vorsorgeStand } from "./lohn-vorsorge.ts";

/*
 * Lohnsteuerbescheinigung ohne die Beiträge auf steuerfreien Lohn: LStH 2026, Anhang 23 I, „Bescheinigung bei steuerfreiem oder
 * pauschal besteuertem Arbeitslohn“. Von Hand: Beiträge des Jahres mal steuerpflichtiger durch ganzen beitragspflichtigen Lohn.
 */

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 5220_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const BETRIEBSRENTE: LohnVorsorge = {
  ...{ id: "11111111-1111-4111-8111-111111111111", weg: "direktversicherung", anbieter: "Muster Leben", vertragsnummer: "DV 4711" },
  ...{ ab: "2026-01-01", bis: null, abstand: 1, umwandlung: 0, einmalzahlung: false, zuschuss: 0, arbeitgeber: 600_00 },
  ...{ foerderung: false, beitrag2016: 0, ruht: false, lastschrift: false, iban: "", zweck: "" },
};

function jahr(s: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}) {
  const abrechnungen: (LstbAbrechnung & { vorsorge: ReturnType<typeof vorsorgeStand> })[] = [];
  for (let monat = 1; monat <= 12; monat++) {
    const stand = vorsorgeStand(abrechnungen);
    const r = lohnabrechnung({ jahr: 2026, monat, bundesland: "HB", stammdaten: s, vorsorgeStand: stand, ...mehr });
    if (!r.ok) throw new Error(r.meldung);
    const zahltag = `2026-${String(monat).padStart(2, "0")}-28`;
    abrechnungen.push({ ...r, monat, zahltag, stammdaten: s, steuerfrei: steuerfreiMitBeitraegen(r.bestandteile), vorsorge: vorsorgeStand(r.bestandteile) });
  }
  const b = lohnsteuerbescheinigung({ jahr: 2026, eintritt: s.eintritt, austritt: null, abrechnungen, entwuerfe: [], heute: "2027-01-05" });
  if (b.status !== "bereit") throw new Error(b.meldung);
  return { werte: b.werte, steuerfrei: abrechnungen.reduce((n, a) => n + (a.steuerfrei ?? 0), 0) };
}

describe("Zeilen 22a bis 27 ohne Beiträge auf steuerfreien Lohn", () => {
  it("Betriebsrente 600 € im Monat: über 4 % sind 3.144 € beitragspflichtig und steuerfrei (§ 3 Nr. 63 EStG)", () => {
    const { werte, steuerfrei } = jahr({ ...PERSON, vorsorge: [BETRIEBSRENTE] });
    expect(steuerfrei).toBe(3144_00);
    // 6.117,91 € × 62.640 / 65.784 und so weiter
    expect(werte).toMatchObject({
      bruttoarbeitslohn: 62_640_00,
      ...{ rvArbeitgeber: 5825_52, rvArbeitnehmer: 5825_52, kvArbeitnehmer: 5477_86, pvArbeitnehmer: 1502_51, avArbeitnehmer: 814_32 },
    });
  });

  it("40 Nachtstunden bei 30 € Grundlohn: über 25 € sind 50 € im Monat beitragspflichtig (§ 1 Abs. 1 Nr. 1 SvEV)", () => {
    const p = lohnposten("nachtzuschlag", LOHNARTEN.nachtzuschlag, { betrag: null, menge: 40_00, satz: null, bezeichnung: "" }, 30_00);
    if (!p.ok) throw new Error(p.meldung);
    const { werte, steuerfrei } = jahr(PERSON, { posten: [p.posten] });
    expect(steuerfrei).toBe(600_00);
    expect(werte).toMatchObject({
      ...{ rvArbeitgeber: 5825_52, rvArbeitnehmer: 5825_52, kvArbeitnehmer: 5481_06, pvArbeitnehmer: 1503_36, avArbeitnehmer: 814_32 },
    });
  });

  it("freiwillig Versicherte: Zeilen 24 bis 26 ganz, 22, 23 und 27 im Verhältnis", () => {
    const freiwillig = { ...PERSON, monatsgehalt: 7000_00, kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true } } as const;
    const [mit, ohne] = [jahr({ ...freiwillig, vorsorge: [BETRIEBSRENTE] }), jahr(freiwillig)];
    // Beide über 5.812,50 €: 8,75 % und 2,4 % für die Person, der Betrieb zahlt 8,75 % und 1,8 %
    for (const j of [mit, ohne]) {
      expect(j.werte).toMatchObject({ zuschussGkv: 12 * 508_59, kvArbeitnehmer: 24 * 508_59, zuschussPv: 12 * 104_63, pvArbeitnehmer: 12 * (104_63 + 139_50) });
    }
    expect([mit.werte.rvArbeitnehmer, ohne.werte.rvArbeitnehmer]).toEqual([7812_00, 7812_00]);
  });
});
