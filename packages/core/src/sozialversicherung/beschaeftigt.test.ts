import { describe, expect, it } from "vitest";
import { uebergang } from "./beschaeftigt.ts";
import { type SvBeschaeftigt, type SvEingabe, sozialversicherung, sozialversicherungJahr, svBeschaeftigtJahr } from "./index.ts";

/**
 * Sozialversicherungspflichtig Beschäftigte. Wo eine Quelle den Betrag nennt, steht sie am Test. Sonst ist der Wert von
 * Hand aus den Sätzen in `werte-beschaeftigt.ts` gerechnet, und der Rechenweg steht im Kommentar.
 */

/** Gesetzlich versichert mit dem durchschnittlichen Zusatzbeitrag 2026 (2,9 %), U1 1,6 % und U2 0,44 % als Kassensätze */
const ANGESTELLT: SvBeschaeftigt = {
  personengruppe: "beschaeftigt",
  entgelt: 4000_00,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  sachsen: false,
  umlagen: { u1: 160, u2: 44 },
};

function rechne(eingabe: SvEingabe, jahr = 2026) {
  const r = sozialversicherung(jahr, eingabe);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("sozialversicherungspflichtig beschäftigt", () => {
  it("teilt KV, PV, RV und AV je zur Hälfte und rechnet die Umlagen vom RV-Entgelt", () => {
    // 4.000 € × 7,3 %, × 1,45 % (halber Zusatzbeitrag), × 1,8 %, × 9,3 %, × 1,3 %; Umlagen 1,6 %, 0,44 %, 0,15 %
    expect(rechne(ANGESTELLT)).toEqual({
      ok: true,
      personengruppe: "beschaeftigt",
      bemessung: { kvPv: 4000_00, rvAv: 4000_00, arbeitnehmer: null },
      kv: { an: 292_00, ag: 292_00 },
      kvZusatz: { an: 58_00, ag: 58_00 },
      pv: { an: 72_00, ag: 72_00 },
      rv: { an: 372_00, ag: 372_00 },
      av: { an: 52_00, ag: 52_00 },
      umlagen: { u1: 64_00, u2: 17_60, insolvenzgeld: 6_00 },
      pauschsteuer: 0,
      arbeitnehmer: 846_00,
      arbeitgeber: 933_60,
    });
  });

  it("deckelt KV und PV an der BBG von 5.812,50 €, RV und AV an 8.450 €", () => {
    // PV-Höchstbeitrag je Seite 104,63 € (IKK classic, Rechengrößen 01/2026: Zuschuss PV bundesweit 104,63 €)
    const ueber = rechne({ ...ANGESTELLT, entgelt: 6000_00 });
    expect(ueber.bemessung).toEqual({ kvPv: 5812_50, rvAv: 6000_00, arbeitnehmer: null });
    expect(ueber.kv).toEqual({ an: 424_31, ag: 424_31 }); // 5.812,50 € × 7,3 % = 424,3125 €
    expect(ueber.kvZusatz).toEqual({ an: 84_28, ag: 84_28 }); // 5.812,50 € × 1,45 % = 84,28125 €
    expect(ueber.pv).toEqual({ an: 104_63, ag: 104_63 });
    expect(ueber.rv.an).toBe(558_00);
    const weitUeber = rechne({ ...ANGESTELLT, entgelt: 9000_00 });
    expect(weitUeber.bemessung.rvAv).toBe(8450_00);
    expect(weitUeber.rv).toEqual({ an: 785_85, ag: 785_85 }); // 8.450 € × 9,3 %
    expect(weitUeber.av).toEqual({ an: 109_85, ag: 109_85 }); // 8.450 € × 1,3 %
    expect(weitUeber.umlagen).toEqual({ u1: 135_20, u2: 37_18, insolvenzgeld: 12_68 }); // 12,675 € → 12,68 €
    // Genau an der Grenze wie darüber
    expect(rechne({ ...ANGESTELLT, entgelt: 5812_50 }).kv).toEqual(ueber.kv);
    expect(rechne({ ...ANGESTELLT, entgelt: 8450_00 }).rv).toEqual(weitUeber.rv);
  });

  it("rechnet den Zusatzbeitrag der Kasse getrennt, auch mit ungeradem Satz", () => {
    // 4.000 € × 2,45 % / 2 = 49,00 €; 3.333,33 € × 7,3 % = 243,333 € und × 1,225 % = 40,833 € (zusammen gerechnet
    // wären es 284,17 € statt 243,33 € + 40,83 €)
    expect(rechne({ ...ANGESTELLT, kv: { art: "gesetzlich", zusatzbeitrag: 245 } }).kvZusatz).toEqual({ an: 49_00, ag: 49_00 });
    const krumm = rechne({ ...ANGESTELLT, entgelt: 3333_33, kv: { art: "gesetzlich", zusatzbeitrag: 245 } });
    expect([krumm.kv.an, krumm.kvZusatz.an]).toEqual([243_33, 40_83]);
  });

  it("deckelt 2027 KV und PV an 6.375 €, RV und AV an 8.850 €", () => {
    const r = rechne({ ...ANGESTELLT, entgelt: 9500_00 }, 2027);
    expect(r.bemessung).toEqual({ kvPv: 6375_00, rvAv: 8850_00, arbeitnehmer: null });
    expect(r.kv.an).toBe(465_38); // 6.375 € × 7,3 % = 465,375 €
    expect(r.pv.ag).toBe(114_75); // 6.375 € × 1,8 %
    expect(r.rv.an).toBe(823_05); // 8.850 € × 9,3 %
  });

  it("rechnet U1 nur, wenn der Arbeitgeber teilnimmt", () => {
    expect(rechne({ ...ANGESTELLT, umlagen: { u1: null, u2: 44 } }).umlagen).toEqual({ u1: 0, u2: 17_60, insolvenzgeld: 6_00 });
  });
});

describe("Pflegeversicherung", () => {
  // Sätze: TK und AOK, Beitragssätze 2026; DRV summa summarum „Beitragstragung“ (Sachsen 2,3 % / 1,3 %, kinderlos 2,9 %)
  it.each([
    ["kinderlos", { kinderlosenzuschlag: true, kinderUnter25: 0 }, false, { an: 96_00, ag: 72_00 }], // 2,4 % / 1,8 %
    ["ohne Kinder unter 23", { kinderlosenzuschlag: false, kinderUnter25: 0 }, false, { an: 72_00, ag: 72_00 }],
    ["zwei Kinder unter 25", { kinderlosenzuschlag: false, kinderUnter25: 2 }, false, { an: 62_00, ag: 72_00 }], // 1,55 %
    ["drei Kinder unter 25", { kinderlosenzuschlag: false, kinderUnter25: 3 }, false, { an: 52_00, ag: 72_00 }], // 1,3 %
    ["sechs Kinder unter 25 (höchstens vier Abschläge)", { kinderlosenzuschlag: false, kinderUnter25: 6 }, false, { an: 32_00, ag: 72_00 }], // 0,8 %
    ["Sachsen", { kinderlosenzuschlag: false, kinderUnter25: 1 }, true, { an: 92_00, ag: 52_00 }], // 2,3 % / 1,3 %
    ["Sachsen kinderlos", { kinderlosenzuschlag: true, kinderUnter25: 0 }, true, { an: 116_00, ag: 52_00 }], // 2,9 % / 1,3 %
    ["Sachsen mit drei Kindern", { kinderlosenzuschlag: false, kinderUnter25: 3 }, true, { an: 72_00, ag: 52_00 }], // 1,8 % / 1,3 %
  ] as const)("%s", (_, pflege, sachsen, pv) => {
    expect(rechne({ ...ANGESTELLT, pflege, sachsen }).pv).toEqual(pv);
  });

  it("deckelt Sachsen an der BBG", () => {
    // Arbeitgeber 5.812,50 € × 1,3 % = 75,56 € (IKK classic, Rechengrößen 01/2026: Zuschuss PV Sachsen 75,56 €)
    expect(rechne({ ...ANGESTELLT, entgelt: 7000_00, sachsen: true }).pv).toEqual({ an: 133_69, ag: 75_56 });
  });

  it("rundet Beitrag und Zuschlag des Beschäftigten einmal, wie die Beitragstabelle der KKH ab 1.1.2026", () => {
    // 5.812,50 € × 2,4 % = 139,50 €; getrennt gerundet wären es 104,63 € + 34,88 € = 139,51 € (§ 2 Abs. 1 Satz 3 und 4 BVV)
    expect(rechne({ ...ANGESTELLT, entgelt: 6000_00, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } }).pv).toEqual({ an: 139_50, ag: 104_63 });
  });
});

describe("private Krankenversicherung", () => {
  const privat = (beitragKv: number, beitragPv: number, entgelt = 7000_00): SvBeschaeftigt => ({
    ...ANGESTELLT,
    entgelt,
    kv: { art: "privat", beitragKv, beitragPv },
  });

  it("führt nur RV und AV ab und zahlt höchstens den halben Beitrag als Zuschuss (§ 257 Abs. 2 SGB V, § 61 Abs. 2 SGB XI)", () => {
    const r = rechne(privat(600_01, 80_00));
    expect([r.kv, r.kvZusatz, r.pv]).toEqual(Array(3).fill({ an: 0, ag: 0 }));
    expect(r.rv.an).toBe(651_00);
    expect(r.zuschuss).toEqual({ kv: 300_00, pv: 40_00 });
    expect(r.arbeitgeber).toBe(651_00 + 91_00 + 112_00 + 30_80 + 10_50);
  });

  it("deckelt den Zuschuss 2026 bei 508,59 € und 104,63 €", () => {
    // Höchstzuschuss 2026: 5.812,50 € × 8,75 % = 508,59 € (GKV-Spitzenverband, Höchstzuschüsse); PV 5.812,50 € × 1,8 %
    expect(rechne(privat(1500_00, 400_00)).zuschuss).toEqual({ kv: 508_59, pv: 104_63 });
    expect(rechne({ ...privat(1500_00, 400_00), sachsen: true }).zuschuss).toEqual({ kv: 508_59, pv: 75_56 });
  });

  it("rechnet sie im Übergangsbereich nicht", () => {
    expect(sozialversicherung(2026, privat(300_00, 40_00, 1500_00))).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });
});

describe("Übergangsbereich (Midijob)", () => {
  it("rechnet Beispiel 7 des TK-Beratungsblatts zum Übergangsbereich (03/2026) nach", () => {
    // TK, „Beschäftigungen im Übergangs-/Midijobbereich“, Stand 03/2026, Beispiel 7 (Frau Meier, 1.000 €, TK-Zusatzbeitrag
    // 2,69 %, kinderlos): https://www.tk.de/resource/blob/2031420/c5924456e673ed942a4be369a4ad070f/beratungsblatt-beschaeftigung-im-uebergangs-midijobbereich-data.pdf
    const r = rechne({
      ...ANGESTELLT,
      entgelt: 1000_00,
      kv: { art: "gesetzlich", zusatzbeitrag: 269 },
      pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
    });
    expect(r.bemessung).toEqual({ kvPv: 854_06, rvAv: 854_06, arbeitnehmer: 568_36 });
    expect(r.kv).toEqual({ an: 41_49, ag: 83_21 }); // Gesamt 124,70 €
    expect(r.kvZusatz).toEqual({ an: 7_64, ag: 15_34 }); // Gesamt 22,98 €
    expect(r.pv).toEqual({ an: 10_23 + 5_12, ag: 20_51 }); // PV 30,74 €, Zuschlag 5,12 € allein beim AN
    expect(r.rv).toEqual({ an: 52_86, ag: 106_00 }); // Gesamt 158,86 €
    expect(r.av).toEqual({ an: 7_39, ag: 14_81 }); // Gesamt 22,20 €
    // Summen der Tabelle: Gesamt 364,60 €, AG 239,87 €, AN 124,73 €
    expect(r.arbeitnehmer).toBe(124_73);
    expect(r.arbeitgeber - r.umlagen.u1 - r.umlagen.u2 - r.umlagen.insolvenzgeld).toBe(239_87);
  });

  it("rechnet 1.200 € wie die Midijob-Rechner und die Umlagen von der reduzierten Einnahme", () => {
    // 1.200 €: BE 1.083,25 €, BE-AN 854,69 €; RV 79,49 € / 121,99 € (Midijob-Rechner 2026 von smart-rechner.de);
    // übrige Zweige nach § 2 Abs. 2 BVV wie im TK-Beispiel. Umlagen vom Gesamtbetrag (§ 358 Abs. 2 SGB III).
    expect(rechne({ ...ANGESTELLT, entgelt: 1200_00 })).toEqual({
      ok: true,
      personengruppe: "beschaeftigt",
      bemessung: { kvPv: 1083_25, rvAv: 1083_25, arbeitnehmer: 854_69 },
      kv: { an: 62_39, ag: 95_77 },
      kvZusatz: { an: 12_39, ag: 19_03 },
      pv: { an: 15_38, ag: 23_62 },
      rv: { an: 79_49, ag: 121_99 },
      av: { an: 11_11, ag: 17_05 },
      umlagen: { u1: 17_33, u2: 4_77, insolvenzgeld: 1_62 },
      pauschsteuer: 0,
      arbeitnehmer: 180_76,
      arbeitgeber: 301_18,
    });
  });

  it("schlägt den Kinderlosenzuschlag aus der Gesamteinnahme auf den Arbeitnehmeranteil", () => {
    // § 2 Abs. 2 Satz 6 BVV: Zuschlag auf die Einnahme nach § 20 Abs. 2a Satz 1 SGB IV, wie im TK-Beispiel 7;
    // 1.083,25 € × 0,6 % = 6,4995 € → 6,50 €; AN 15,38 € + 6,50 € = 21,88 €
    expect(rechne({ ...ANGESTELLT, entgelt: 1200_00, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } }).pv).toEqual({ an: 21_88, ag: 23_62 });
  });

  it("zieht Kinderabschläge aus der Arbeitnehmereinnahme ab", () => {
    // § 2 Abs. 2 Satz 7 BVV: drei Kinder = 0,5 Punkte auf 854,69 € = 4,27 €; AN 15,38 € − 4,27 €, AG unverändert
    expect(rechne({ ...ANGESTELLT, entgelt: 1200_00, pflege: { kinderlosenzuschlag: false, kinderUnter25: 3 } }).pv).toEqual({ an: 11_11, ag: 23_62 });
  });

  it("beginnt einen Cent über der Geringfügigkeitsgrenze von 603 €", () => {
    // 603,01 €: Gesamt 0,6619 × 603 € + 1,1459… × 0,01 € = 399,14 €, AN 2.000 / 1.397 × 0,01 € = 0,01 €
    const r = rechne({ ...ANGESTELLT, entgelt: 603_01 });
    expect(r.bemessung).toEqual({ kvPv: 399_14, rvAv: 399_14, arbeitnehmer: 1 });
    expect(r.rv).toEqual({ an: 0, ag: 74_24 }); // 0,01 € × 9,3 % rundet auf 0; 2 × 37,12 €
    expect(r.arbeitnehmer).toBe(0);
  });

  it("endet bei 2.000 € mit vollen Anteilen und rechnet ab 2.000,01 € regulär", () => {
    const oben = rechne({ ...ANGESTELLT, entgelt: 2000_00 });
    expect(oben.bemessung).toEqual({ kvPv: 2000_00, rvAv: 2000_00, arbeitnehmer: 2000_00 });
    expect(oben.rv).toEqual({ an: 186_00, ag: 186_00 });
    const darueber = rechne({ ...ANGESTELLT, entgelt: 2000_01 });
    expect(darueber.bemessung).toEqual({ kvPv: 2000_01, rvAv: 2000_01, arbeitnehmer: null });
    expect(darueber.rv).toEqual({ an: 186_00, ag: 186_00 });
  });

  it("rechnet Sachsen wie Beispiel 9 im Gemeinsamen Rundschreiben zum Übergangsbereich vom 20.12.2022", () => {
    // 1.100 € mit den Werten von 2023 (520 €, F 0,6922, PV 3,05 %, Zuschlag 0,35 %): BE 1.002,67 €, BE-AN 783,78 €,
    // PV 30,58 €, Anteil des Beschäftigten 15,87 €, Zuschlag 3,51 €
    const w = {
      ...sozialversicherungJahr(2026)!.werte,
      ...svBeschaeftigtJahr(2026)!.werte,
      geringfuegigkeitsgrenze: 520_00,
      faktorF: 6922,
      pv: 305,
      pvAnSachsen: 202.5,
      pvAgSachsen: 102.5,
      pvZuschlagKinderlos: 35,
    };
    const r = uebergang({ ...ANGESTELLT, entgelt: 1100_00, sachsen: true, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } }, w);
    expect(r.bemessung).toEqual({ kvPv: 1002_67, rvAv: 1002_67, arbeitnehmer: 783_78 });
    expect(r.pv).toEqual({ an: 15_87 + 3_51, ag: 30_58 - 15_87 });
  });

  it("entscheidet nach dem regelmäßigen Entgelt, nicht nach dem Monat (§ 20 Abs. 2 SGB IV)", () => {
    // Regulär beschäftigt mit einem schwachen Monat: volle hälftige Beiträge
    const schwach = rechne({ ...ANGESTELLT, entgelt: 1500_00, regelmaessigesEntgelt: 3000_00 });
    expect(schwach.bemessung).toEqual({ kvPv: 1500_00, rvAv: 1500_00, arbeitnehmer: null });
    expect(schwach.rv).toEqual({ an: 139_50, ag: 139_50 });
    // Midijob mit einem starken Monat über 2.000 €
    const stark = rechne({ ...ANGESTELLT, entgelt: 2500_00, regelmaessigesEntgelt: 1500_00 });
    expect(stark.rv).toEqual({ an: 232_50, ag: 232_50 });
    // Übergangsbereich ausdrücklich abgewählt
    expect(rechne({ ...ANGESTELLT, entgelt: 1500_00, uebergangsbereich: false }).bemessung.arbeitnehmer).toBeNull();
  });

  it("bemisst einen Midijob-Monat bis 603 € mit F × Entgelt, der Arbeitgeber trägt den Beitrag (§ 2 Abs. 2 Satz 2 und 5 BVV)", () => {
    // 500 € × 0,6619 = 330,95 €; RV 2 × 30,78 € (330,95 € × 9,3 % = 30,778 €); nur der Kinderlosenzuschlag geht vom Lohn ab:
    // 330,95 € × 0,6 % = 1,99 €
    const r = rechne({ ...ANGESTELLT, entgelt: 500_00, regelmaessigesEntgelt: 1500_00, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } });
    expect(r.bemessung).toEqual({ kvPv: 330_95, rvAv: 330_95, arbeitnehmer: 0 });
    expect(r.rv).toEqual({ an: 0, ag: 61_56 });
    expect(r.arbeitnehmer).toBe(1_99);
  });

  it("verweist bei einem regelmäßigen Entgelt bis zur Geringfügigkeitsgrenze auf den Minijob", () => {
    expect(sozialversicherung(2026, { ...ANGESTELLT, entgelt: 603_00 })).toMatchObject({ ok: false, meldung: expect.stringContaining("Minijob") });
    // 2027 liegt die Grenze bei 633 €
    expect(sozialversicherung(2027, { ...ANGESTELLT, entgelt: 633_00 }).ok).toBe(false);
    expect(sozialversicherung(2027, { ...ANGESTELLT, entgelt: 633_01 }).ok).toBe(true);
  });
});

/** Zähler des Faktors F in Basispunkten: 28 %, ab 2027 KV 14,6 % + 2,9 % und RV 15 % */
const ZAEHLER: Record<number, number> = { 2026: 2800, 2027: 3250 };

describe("Jahre", () => {
  it("hat Werte für 2026 und 2027; 2025 rechnet nur Minijob und Geschäftsführer", () => {
    expect(svBeschaeftigtJahr(2025)).toBeNull();
    expect(sozialversicherung(2025, ANGESTELLT)).toMatchObject({ ok: false });
    // § 55 SGB XI in der Fassung des BGBl. 2026 I Nr. 438 ist verkündet
    expect(svBeschaeftigtJahr(2027)!.vorlaeufig).toBeUndefined();
    expect(svBeschaeftigtJahr(2027)!.werte).toMatchObject({ pv: 360, pvZuschlagKinderlos: 90, bbgPv: 6375_00 });
  });

  it.each([2026, 2027])("Faktor F %i ist der Zähler geteilt durch den Gesamtsozialversicherungsbeitrag (§ 20 Abs. 2a SGB IV)", (jahr) => {
    const w = svBeschaeftigtJahr(jahr)!.werte;
    const gesamt = sozialversicherungJahr(jahr)!.werte.rv + w.av + w.kv + w.kvZusatzDurchschnitt + w.pv;
    expect(w.faktorF).toBe(Math.round((ZAEHLER[jahr]! / gesamt) * 10_000));
  });
});

describe("nicht unterstützte und ungültige Eingaben", () => {
  it.each([
    ["mehrfachbeschaeftigung", { mehrfachbeschaeftigung: true }, "Mehrfachbeschäftigung"],
    ["kurzfristig", { kurzfristig: true }, "kurzfristige Beschäftigung"],
    ["auszubildend", { auszubildend: true }, "Auszubildende"],
    ["privathaushalt", { privathaushalt: true }, "Minijob im Privathaushalt"],
  ] as const)("lehnt %s ab, statt zu rechnen", (_, zusatz, text) => {
    expect(sozialversicherung(2026, { ...ANGESTELLT, ...zusatz })).toEqual({
      ok: false,
      grund: "nicht-unterstuetzt",
      meldung: `Sozialversicherung mit ${text} ist nicht unterstützt.`,
    });
  });

  it.each([
    ["Cent-Bruchteile", { entgelt: 100.5 }, "Das Entgelt muss ein ganzer, nicht negativer Betrag in Cent sein."],
    ["negatives Entgelt", { entgelt: -1 }, "Das Entgelt muss ein ganzer, nicht negativer Betrag in Cent sein."],
    [
      "Zusatzbeitrag in Prozent",
      { kv: { art: "gesetzlich", zusatzbeitrag: 2.9 } },
      "Der Zusatzbeitrag muss ein ganzer, nicht negativer Satz in Basispunkten sein.",
    ],
    ["negative Umlage", { umlagen: { u1: null, u2: -1 } }, "Die Umlagesätze müssen ganze, nicht negative Sätze in Basispunkten sein."],
    ["Zuschlag trotz Kind", { pflege: { kinderlosenzuschlag: true, kinderUnter25: 1 } }, "Mit Kindern fällt kein Zuschlag für Kinderlose an."],
    ["halbe Kinder", { pflege: { kinderlosenzuschlag: false, kinderUnter25: 1.5 } }, "Die Zahl der Kinder unter 25 muss eine ganze, nicht negative Zahl sein."],
    ["31 SV-Tage", { svTage: 31 }, "Die SV-Tage müssen eine ganze Zahl von 0 bis 30 sein."],
  ])("lehnt %s ab", (_, zusatz, meldung) => {
    expect(sozialversicherung(2026, { ...ANGESTELLT, ...(zusatz as Partial<SvBeschaeftigt>) })).toEqual({ ok: false, grund: "ungueltig", meldung });
  });

  it("lehnt ein regelmäßiges Entgelt in Euro ab", () => {
    expect(sozialversicherung(2026, { ...ANGESTELLT, regelmaessigesEntgelt: 40.5 })).toMatchObject({ ok: false, grund: "ungueltig" });
  });
});
