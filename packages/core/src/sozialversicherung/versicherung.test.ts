import { describe, expect, it } from "vitest";
import { uebergang } from "./beschaeftigt.ts";
import { type SvBeschaeftigt, sozialversicherung, sozialversicherungJahr, svBeschaeftigtJahr, type SvVersicherung } from "./index.ts";

/** Ohne Quelle am Test ist der Wert von Hand gerechnet; Sätze 2026: KV 14,6 % und 14,0 %, Zusatzbeitrag im Durchschnitt 2,9 %, PV 3,6 %, RV 18,6 %, AV 2,6 % */
const PERSON: SvBeschaeftigt = {
  personengruppe: "beschaeftigt",
  entgelt: 1100_00,
  kv: { art: "gesetzlich", zusatzbeitrag: 200 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  sachsen: false,
  umlagen: { u1: 160, u2: 44 },
};
const AUSBILDUNG: SvVersicherung = { kv: "voll", rv: "voll", av: "voll", ausbildung: true };
const WERKSTUDENT: SvVersicherung = { kv: "frei", rv: "voll", av: "frei" };
const RENTNER: SvVersicherung = { kv: "ermaessigt", rv: "arbeitgeber", av: "arbeitgeber" };
const EINMAL = { svTage: 360, bisher: { kv: 3300_00, pv: 3300_00, rvAv: 3300_00 }, maerz: false, vereinbart: true };

function rechne(eingabe: Partial<SvBeschaeftigt>, jahr = 2026) {
  const r = sozialversicherung(jahr, { ...PERSON, ...eingabe });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const meldung = (eingabe: Partial<SvBeschaeftigt>) => {
  const r = sozialversicherung(2026, { ...PERSON, ...eingabe });
  return r.ok ? null : r.meldung;
};

describe("Ausbildung", () => {
  it("rechnet mit halben Anteilen aus der ganzen Vergütung, nie im Übergangsbereich (§ 20 Abs. 2a Satz 9 SGB IV)", () => {
    const r = rechne({ versicherung: AUSBILDUNG });
    expect(r.bemessung).toEqual({ kvPv: 1100_00, rvAv: 1100_00, arbeitnehmer: null });
    expect([r.kv, r.kvZusatz, r.pv, r.rv, r.av]).toEqual([80_30, 11_00, 19_80, 102_30, 14_30].map((n) => ({ an: n, ag: n })));
    expect(rechne({ versicherung: AUSBILDUNG, entgelt: 500_00 }).rv).toEqual({ an: 46_50, ag: 46_50 });
  });

  it("lässt bis 325 € den Betrieb alles tragen, auch den Zuschlag für Kinderlose, mit dem durchschnittlichen Zusatzbeitrag", () => {
    // BARMER, „Geringverdienergrenze“ (https://www.barmer.de/firmenkunden/sozialversicherung/sozialversicherungslexikon/geringverdienergrenze-1057498)
    const r = rechne({ versicherung: AUSBILDUNG, entgelt: 300_00, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } });
    expect(r.arbeitnehmer).toBe(0);
    // 2 × 300 € × 7,3 %, × 1,45 %, × 9,3 %, × 1,3 %; PV 300 € × 1,8 % + 300 € × 2,4 %
    expect([r.kv.ag, r.kvZusatz.ag, r.pv.ag, r.rv.ag, r.av.ag]).toEqual([43_80, 8_70, 5_40 + 7_20, 55_80, 7_80]);
    expect(rechne({ versicherung: AUSBILDUNG, entgelt: 325_00 }).arbeitnehmer).toBe(0);
    expect(rechne({ versicherung: AUSBILDUNG, entgelt: 325_01 }).rv.an).toBe(30_23);
    // Ein halber Monat mit 200 € sind 400 € auf den Monat bezogen
    expect(rechne({ versicherung: AUSBILDUNG, entgelt: 200_00, svTage: 15 }).rv.an).toBe(18_60);
  });

  it("teilt bei einer Einmalzahlung nur, was über 325 € hinausgeht (§ 20 Abs. 3 Satz 2 SGB IV)", () => {
    const r = rechne({
      versicherung: AUSBILDUNG,
      entgelt: 300_00,
      pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
      einmalzahlung: { ...EINMAL, betrag: 500_00 },
    });
    // Allein: 325 €; geteilt: 475 €. RV 2 × 27,90 + 2 × 2,33 + 44,18 beim Betrieb
    expect(r.rv).toEqual({ an: 44_18, ag: 55_80 + 4_66 + 44_18 });
    expect(r.kvZusatz.an).toBe(6_89); // 475 € × 1,45 %
    expect(r.pv.an).toBe(11_40); // 475 € × 2,4 %
    expect(r.einmalig?.rvAv).toBe(500_00);
    expect(r.umlagen).toEqual({ u1: 4_80, u2: 1_32, insolvenzgeld: 1_20 });
  });

  it("nennt, was es nicht rechnet", () => {
    expect(meldung({ versicherung: AUSBILDUNG, entgelt: 40_00 })).toContain("Mindestbetrag");
    expect(meldung({ versicherung: AUSBILDUNG, kv: { art: "privat", beitragKv: 0, beitragPv: 0 } })).toContain("pflichtversichert");
  });
});

describe("Studium", () => {
  it("rechnet Werkstudenten nur mit Rentenversicherung, auch im Übergangsbereich", () => {
    // 1.100 € mit den Werten 2026: BE 966,95 €, BE-AN 711,52 €
    const r = rechne({ versicherung: WERKSTUDENT });
    const alle = rechne({});
    expect([r.kv, r.kvZusatz, r.pv, r.av]).toEqual(Array(4).fill({ an: 0, ag: 0 }));
    expect(r.rv).toEqual(alle.rv);
    expect(r.umlagen).toEqual(alle.umlagen);
    expect(r.bemessung).toEqual({ ...alle.bemessung, kvPv: 0 });
    expect(meldung({ versicherung: WERKSTUDENT, entgelt: 500_00 })).toContain("geringfügig");
  });

  it("zahlt Werkstudenten mit privater Krankenversicherung keinen Zuschuss (§ 257 Abs. 2 SGB V)", () => {
    const r = rechne({ versicherung: WERKSTUDENT, entgelt: 2500_00, kv: { art: "privat", beitragKv: 200_00, beitragPv: 30_00 } });
    expect(r.zuschuss).toEqual({ kv: 0, pv: 0 });
    expect(r.arbeitnehmer).toBe(232_50);
  });

  it("lässt ein vorgeschriebenes Praktikum im Studium ohne Beiträge, aber mit Umlagen aus dem Entgelt", () => {
    const r = rechne({ versicherung: { kv: "frei", rv: "frei", av: "frei", ausbildung: true }, entgelt: 500_00 });
    expect([r.arbeitnehmer, r.arbeitgeber]).toEqual([0, 8_00 + 2_20 + 75]);
    expect(r.bemessung).toEqual({ kvPv: 0, rvAv: 0, arbeitnehmer: null });
  });
});

describe("Rente", () => {
  it("rechnet mit voller Altersrente den ermäßigten Satz und nur den Anteil des Betriebs zur RV und AV", () => {
    const r = rechne({ versicherung: RENTNER, entgelt: 3000_00 });
    expect([r.kv, r.rv, r.av]).toEqual([
      { an: 210_00, ag: 210_00 },
      { an: 0, ag: 279_00 },
      { an: 0, ag: 39_00 },
    ]);
  });

  it("nimmt im Übergangsbereich den halben Satz auf die reduzierte Einnahme (Gemeinsames Rundschreiben, 4.3.3.6)", () => {
    const r = rechne({ versicherung: RENTNER });
    const be = r.bemessung.rvAv;
    expect(be).toBeLessThan(1100_00);
    expect([r.rv, r.av]).toEqual([
      { an: 0, ag: Math.round(be * 0.093) },
      { an: 0, ag: Math.round(be * 0.013) },
    ]);
  });

  it("rechnet auch den Zuschuss zur privaten Krankenversicherung mit dem ermäßigten Satz (§ 257 Abs. 2 Satz 3 SGB V)", () => {
    const r = rechne({ versicherung: RENTNER, entgelt: 6000_00, kv: { art: "privat", beitragKv: 1500_00, beitragPv: 400_00 } });
    expect(r.zuschuss?.kv).toBe(491_16); // 5.812,50 € × 8,45 %
  });
});

describe("Versorgungswerk", () => {
  const BEFREIT: SvVersicherung = { kv: "voll", rv: "befreit", av: "voll" };

  it("zahlt den Anteil zur Rentenversicherung als Zuschuss (§ 172a SGB VI)", () => {
    const r = rechne({ versicherung: BEFREIT, entgelt: 9000_00 });
    expect(r.rv).toEqual({ an: 0, ag: 0 });
    expect(r.zuschuss).toEqual({ kv: 0, pv: 0, rv: 785_85, rvBeitrag: 2 * 785_85 });
    expect(r.umlagen.u2).toBe(37_18);
  });

  it("rechnet Beispiel 12 des Gemeinsamen Rundschreibens zum Übergangsbereich nach", () => {
    // 1.280 €, Werte 2023; der Zuschuss folgt der Fassung des § 172a SGB VI seit 22.1.2026: Anteil bei Versicherungspflicht
    const w = {
      ...sozialversicherungJahr(2026)!.werte,
      ...svBeschaeftigtJahr(2026)!.werte,
      ...{ geringfuegigkeitsgrenze: 520_00, faktorF: 6922, pv: 305, pvZuschlagKinderlos: 35 },
    };
    const r = uebergang(
      {
        ...PERSON,
        versicherung: BEFREIT,
        entgelt: 1280_00,
        kv: { art: "gesetzlich", zusatzbeitrag: 90 },
        pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
      },
      w,
    );
    expect(r.bemessung).toEqual({ kvPv: 1202_13, rvAv: 1202_13, arbeitnehmer: 1027_03 });
    expect([r.kv.an, r.kvZusatz.an, r.kv.ag + r.kvZusatz.ag]).toEqual([74_97, 4_62, 106_75]);
    expect(r.pv).toEqual({ an: 15_66 + 4_21, ag: 21_00 });
    expect(r.av).toEqual({ an: 13_35, ag: 17_91 });
    expect(r.zuschuss).toMatchObject({ rv: 223_60 - 95_51, rvBeitrag: 223_60 });
  });
});

it("zählt Monate ohne Beiträge zur Krankenversicherung bei deren Jahresgrenze nicht mit (§ 23a Abs. 3 SGB IV)", () => {
  // Zehn Monate Werkstudent, dann fest angestellt: In der KV zählt nur der November
  const r = rechne({
    entgelt: 4000_00,
    einmalzahlung: { betrag: 3000_00, svTage: 330, svTageKv: 30, bisher: { kv: 0, pv: 0, rvAv: 15000_00 }, maerz: false, vereinbart: true },
  });
  expect(r.einmalig).toMatchObject({ kvPv: 1812_50, rvAv: 3000_00 });
});
