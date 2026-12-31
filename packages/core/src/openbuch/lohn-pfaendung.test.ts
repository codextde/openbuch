import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, vorschussWirkung } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { OHNE_WAGENZUSATZ } from "./lohn-dienstwagen.ts";
import { type LohnPfaendung, pfaendungenImMonat, type PfaendbarerLohn } from "./lohn-pfaendung.ts";
import { versicherungImMonat } from "./lohn-versicherung.ts";
import type { LohnVorsorge } from "./lohn-vorsorge.ts";

const P: LohnPfaendung = {
  id: "11111111-1111-4111-8111-111111111111",
  art: "pfaendung",
  glaeubiger: "Muster Inkasso",
  zugestelltAm: "2026-08-10",
  unterhaltspflichten: 0,
  freibetrag: null,
  betrag: null,
  offen: null,
};
const LOHN: PfaendbarerLohn = { netto: 2500_00, nettoUnterhalt: 2500_00, sachbezug: 0, bar: 2500_00, unpfaendbar: 0 };

function verteile(pfaendungen: Partial<LohnPfaendung>[], lohn: Partial<PfaendbarerLohn> = {}) {
  const r = pfaendungenImMonat(
    pfaendungen.map((p, i) => ({ ...P, id: `p${i}`, ...p })),
    { ...LOHN, ...lohn },
    2026,
    10,
  );
  if (!r.ok) throw new Error(r.meldung);
  return Object.fromEntries(r.posten.map((p) => [p.dritte!.id, -p.betrag]));
}

describe("Verteilung auf die Gläubiger", () => {
  // Tabelle ab Juli 2026 (BGBl. 2026 I Nr. 80): 7/10 von 2.500,00 − 1.587,40 = 638,82
  it("nimmt den Betrag nach der Tabelle und höchstens die Restforderung", () => {
    expect(verteile([{}])).toEqual({ p0: 638_82 });
    expect(verteile([{ offen: 100_00 }])).toEqual({ p0: 100_00 });
    // Eine Unterhaltspflicht: 5/10 von 2.500,00 − 2.184,82
    expect(verteile([{ unterhaltspflichten: 1 }])).toEqual({ p0: 157_59 });
    expect(verteile([{}], { netto: 1500_00, bar: 1500_00 })).toEqual({});
  });

  it("bedient die Gläubiger in der Reihenfolge der Zustellung (§ 804 Abs. 3 ZPO)", () => {
    expect(verteile([{ zugestelltAm: "2026-09-01" }, { offen: 600_00 }])).toEqual({ p1: 600_00, p0: 38_82 });
    // Der zweite nimmt nur, was seine eigene Tabelle über das schon Verteilte hinaus lässt
    expect(verteile([{ offen: 100_00 }, { zugestelltAm: "2026-09-01", unterhaltspflichten: 1 }])).toEqual({ p0: 100_00, p1: 57_59 });
  });

  it("gibt Unterhalt zuerst das Mehr, das nur er erreicht (§ 850d, § 850e Nr. 4 ZPO)", () => {
    const unterhalt = { art: "unterhalt", freibetrag: 1200_00, zugestelltAm: "2026-09-01" } as const;
    // Erweitert pfändbar: 2.500 − 1.200 = 1.300, davon 638,82 auch für andere: 661,18 nur für den Unterhalt
    expect(verteile([{}, unterhalt])).toEqual({ p0: 638_82, p1: 661_18 });
    expect(verteile([{ offen: 200_00 }, unterhalt])).toEqual({ p0: 200_00, p1: 1100_00 });
    expect(verteile([{}, { ...unterhalt, offen: 500_00 }])).toEqual({ p0: 638_82, p1: 500_00 });
  });

  it("lässt der Person, was das Gericht festgesetzt hat (§ 850d Abs. 1 Satz 2 ZPO)", () => {
    const unterhalt = { art: "unterhalt", freibetrag: 1200_00, zugestelltAm: "2026-09-01" } as const;
    // 900 € gehen fest an den ersten; bis zu den 1.500 € des Gerichts bleiben für den Unterhalt 100 €
    expect(verteile([{ betrag: 900_00 }, { ...unterhalt, freibetrag: 1500_00 }])).toEqual({ p0: 900_00, p1: 100_00 });
    // Auch mit einer Unterhaltspflicht, für die die Tabelle nur 157,59 € hergibt, gehen zusammen nur 1.300 € weg
    expect(verteile([{}, { ...unterhalt, unterhaltspflichten: 1 }])).toEqual({ p0: 638_82, p1: 661_18 });
    expect(verteile([{ ...unterhalt, unterhaltspflichten: 1, zugestelltAm: "2026-08-01" }, {}])).toEqual({ p0: 1300_00 });
    // Zwei Beschlüsse: Dem zweiten nach bleiben 1.500 €, 600 € sind schon weg
    expect(
      verteile([
        { ...unterhalt, offen: 600_00 },
        { ...unterhalt, freibetrag: 1500_00, zugestelltAm: "2026-09-02" },
      ]),
    ).toEqual({ p0: 600_00, p1: 400_00 });
    // Unterhalt nimmt 700 €, davon 661,18 € aus dem Mehr, das nur er erreicht; nach der Tabelle bleiben 600 €
    expect(verteile([{ ...unterhalt, offen: 700_00 }, { zugestelltAm: "2026-09-02" }])).toEqual({ p0: 700_00, p1: 600_00 });
  });

  it("gibt Unterhalt mindestens, was die Tabelle hergibt (§ 850d Abs. 1 Satz 3 ZPO)", () => {
    const unterhalt = { art: "unterhalt", freibetrag: 2000_00 } as const;
    expect(verteile([unterhalt])).toEqual({ p0: 638_82 });
    expect(verteile([{ ...unterhalt, unterhaltspflichten: 1 }])).toEqual({ p0: 500_00 });
    expect(verteile([{ ...unterhalt, freibetrag: 2400_00, unterhaltspflichten: 1 }])).toEqual({ p0: 157_59 });
    // Hebt das Gericht den Freibetrag bei einer anderen Pfändung an, bleibt es dabei (§ 850f Abs. 1 ZPO)
    expect(verteile([{ freibetrag: 2000_00 }])).toEqual({ p0: 500_00 });
  });

  it("teilt bei gleichzeitiger Zustellung nach der Höhe der Forderungen (§ 804 Abs. 3 ZPO)", () => {
    // 638,82 im Verhältnis 1 : 3
    expect(verteile([{ offen: 1000_00 }, { offen: 3000_00 }])).toEqual({ p0: 159_71, p1: 479_11 });
    expect(verteile([{ offen: 100_00 }, { offen: 200_00 }])).toEqual({ p0: 100_00, p1: 200_00 });
    // Unterhalt bekommt das Mehr von 661,18 allein, seine übrigen 338,82 teilen die 638,82 mit den 1.000 des anderen
    const unterhalt = { art: "unterhalt", freibetrag: 1200_00, offen: 1000_00 } as const;
    expect(verteile([{ offen: 1000_00 }, unterhalt])).toEqual({ p0: 477_15, p1: 822_85 });
    // Mit Uhrzeit bei allen gilt die Reihenfolge, sonst nicht
    expect(verteile([{ zugestelltUm: "14:00" }, { zugestelltUm: "09:30" }])).toEqual({ p1: 638_82 });
    expect(verteile([{ offen: 1000_00 }, { offen: 3000_00, zugestelltUm: "09:30" }])).toEqual({ p0: 159_71, p1: 479_11 });
    const ohneForderung = pfaendungenImMonat([P, { ...P, id: "p1", offen: 100_00 }], LOHN, 2026, 10);
    expect(!ohneForderung.ok && ohneForderung.meldung).toContain("Uhrzeit der Zustellung");
  });

  it("deckt den unpfändbaren Teil zuerst mit Sachbezügen (§ 850e Nr. 3 ZPO)", () => {
    // Dienstwagen für 600 €: pfändbar bleibt der Betrag aus 2.500 €, ausgezahlt werden sonst nur 1.900 €
    expect(verteile([{}], { bar: 1900_00 })).toEqual({ p0: 638_82 });
    expect(verteile([{}], { bar: 500_00 })).toEqual({ p0: 500_00 });
    // Urlaubsgeld von 800 € ist auch dann nicht dran, wenn in Geld sonst nur 500 € da sind
    expect(verteile([{}], { bar: 1300_00, sachbezug: 2000_00, unpfaendbar: 800_00 })).toEqual({ p0: 500_00 });
  });

  it("nimmt einen Betrag von Hand und verlangt ihn oder den Freibetrag beim Unterhalt", () => {
    expect(verteile([{ betrag: 250_00 }])).toEqual({ p0: 250_00 });
    expect(verteile([{ betrag: 250_00 }, { zugestelltAm: "2026-09-01" }])).toEqual({ p0: 250_00, p1: 388_82 });
    const ohne = pfaendungenImMonat([{ ...P, art: "unterhalt" }], LOHN, 2026, 10);
    expect(!ohne.ok && ohne.meldung).toContain("§ 850d ZPO");
    const frueher = pfaendungenImMonat([P], LOHN, 2025, 6);
    expect(!frueher.ok && frueher.meldung).toContain("nicht hinterlegt");
  });
});

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const VORSORGE: LohnVorsorge = {
  ...{ id: "22222222-2222-4222-8222-222222222222", weg: "direktversicherung", anbieter: "Muster Leben", vertragsnummer: "DV 1", ab: "2026-01-01", bis: null },
  ...{ abstand: 1, umwandlung: 0, einmalzahlung: false, zuschuss: 0, arbeitgeber: 0, foerderung: false, beitrag2016: 0 },
  ...{ ruht: false, lastschrift: false, iban: "", zweck: "" },
};
const bezug = (key: LohnartKey, betrag: number | null, menge: number | null = null, satz: number | null = null) => {
  const r = lohnposten(key, LOHNARTEN[key], { betrag, menge, satz }, 20_00);
  if (!r.ok) throw new Error(r.meldung);
  return r.posten;
};
const STAND = {
  jahresstand: {
    svTage: 270,
    arbeitslohn: 31500_00,
    freibetrag: 0,
    hinzurechnung: 0,
    beitragspflichtig: { kv: 31500_00, pv: 31500_00, rvAv: 31500_00 },
    einmalig: 0,
  },
};
function rechne(mehr: Partial<LohnabrechnungEingabe> = {}, person: Partial<LohnStammdaten> = {}) {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", ...mehr, stammdaten: { ...PERSON, ...person } });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const gepfaendet = (r: ReturnType<typeof rechne>) => r.bestandteile.filter((b) => b.lohnart === "pfaendung").reduce((s, b) => s - b.betrag, 0);
/** 7/10 von dem, was das auf 10 € abgerundete Netto über 1.587,40 € liegt */
const siebenZehntel = (netto: number) => Math.round(((Math.floor(netto / 1000) * 1000 - 1587_40) * 7) / 10);

describe("Pfändung in der Abrechnung", () => {
  it("zieht den Betrag nach dem Netto ab", () => {
    const [ohne, mit] = [rechne(), rechne({ pfaendungen: [P] })];
    expect(gepfaendet(mit)).toBe(siebenZehntel(ohne.netto));
    expect(mit.netto).toBe(ohne.netto);
    expect(mit.auszahlung).toBe(ohne.auszahlung - gepfaendet(mit));
    expect(mit.hinweise.join(" ")).toContain("Netto nach § 850e ZPO");
  });

  it("rechnet nach der Nettomethode: Unpfändbares mit dem Bruttobetrag weg, Steuern nur auf den Rest (BAG 10 AZR 59/12)", () => {
    // 300 € Überstunden zur Hälfte: maßgebend ist das Netto aus 3.650 €
    const ueberstunden = rechne({ posten: [bezug("ueberstunden", null, 15_00, 20_00)], pfaendungen: [P] });
    expect(gepfaendet(ueberstunden)).toBe(siebenZehntel(rechne({}, { monatsgehalt: 3650_00 }).netto));
    // Weihnachtsgeld bis 795 € (1.587,40 € auf 1.590 € aufgerundet, davon die Hälfte): von 1.000 € zählen 205 €
    const weihnachten = rechne({ posten: [bezug("weihnachtsgeld", 1000_00)], pfaendungen: [P], ...STAND });
    expect(gepfaendet(weihnachten)).toBe(siebenZehntel(rechne({ posten: [bezug("weihnachtsgeld", 205_00)], ...STAND }).netto));
    const urlaub = rechne({ posten: [bezug("urlaubsgeld", 800_00)], pfaendungen: [P], ...STAND });
    expect(gepfaendet(urlaub)).toBe(siebenZehntel(rechne().netto));
    // Steuerfreie Nachtzuschläge sind Erschwerniszulagen (BAG 10 AZR 859/16)
    const nacht = rechne({ posten: [bezug("nachtzuschlag", null, 40_00, 5_00)], pfaendungen: [P] });
    expect(gepfaendet(nacht)).toBe(siebenZehntel(rechne().netto));
  });

  it("lässt beim Unterhalt nur die Hälfte des Unpfändbaren frei (§ 850d Abs. 1 Satz 2 ZPO)", () => {
    const r = rechne({
      posten: [bezug("urlaubsgeld", 800_00)],
      pfaendungen: [{ ...P, art: "unterhalt", freibetrag: 1400_00 }],
      ...STAND,
    });
    expect(gepfaendet(r)).toBe(rechne({ posten: [bezug("urlaubsgeld", 400_00)], ...STAND }).netto - 1400_00);
  });

  it("nimmt vermögenswirksame Leistungen und Beiträge zur privaten Versicherung heraus", () => {
    const vwl = [
      { id: "v", institut: "Fonds", vertragsnummer: "", ab: "2026-01-01", bis: null, betrag: 40_00, arbeitgeber: 30_00, ruht: false, iban: "", zweck: "" },
    ];
    expect(gepfaendet(rechne({ pfaendungen: [P] }, { vwl }))).toBe(siebenZehntel(rechne().netto - 10_00));
    const kv = { art: "privat", basisbeitrag: 500_00, arbeitgeberzuschuss: 0, beitragKv: 600_00, beitragPv: 60_00 } as const;
    const privat = { kv, monatsgehalt: 7000_00 };
    const ohne = rechne({}, privat);
    const eigene = 660_00 - (ohne.sv.zuschuss!.kv + ohne.sv.zuschuss!.pv);
    const netto = ohne.netto - eigene;
    // Über 4.866,30 € ist alles pfändbar
    const erwartet = netto > 4866_30 ? siebenZehntel(4866_30) + netto - 4866_30 : siebenZehntel(netto);
    expect(gepfaendet(rechne({ pfaendungen: [P] }, privat))).toBe(erwartet);
  });

  it("geht vor der Verrechnung eines Vorschusses und steht als Verbindlichkeit in der Buchung", () => {
    const r = rechne({ pfaendungen: [{ ...P, offen: 300_00 }], vorschussOffen: 100_00 });
    const ohne = rechne();
    expect(r.auszahlung).toBe(ohne.auszahlung - 400_00);
    const b = lohnBuchung({ art: "beschaeftigt", ...r, svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 }, "SKR03", "gmbh");
    if (!b.ok) throw new Error(b.meldung);
    expect(b.lines).toContainEqual({ account: "1748", debit: 0, credit: 300_00, taxCode: null });
  });

  it("ändert die Einordnung im Übergangsbereich nicht", () => {
    const vwl = [
      { id: "v", institut: "Fonds", vertragsnummer: "", ab: "2026-01-01", bis: null, betrag: 40_00, arbeitgeber: 40_00, ruht: false, iban: "", zweck: "" },
    ];
    // 590 € Gehalt und 40 € vom Betrieb: ohne die Leistungen wäre es ein Minijob
    expect(rechne({ pfaendungen: [P] }, { monatsgehalt: 590_00, vwl }).ok).toBe(true);
  });

  it("zählt vom Dienstwagen nur die Privatfahrten (BAG vom 31.5.2023, 5 AZR 273/22, Rn. 21 bis 27)", () => {
    const wagen = { listenpreis: 40000_00, antrieb: "verbrenner", entfernungKm: 20, ab: "2026-01-01", bis: null } as const;
    // 1 % sind 400 €, die 240 € für die Wege (0,03 %) sind nur zu versteuern
    expect(gepfaendet(rechne({ pfaendungen: [P] }, { dienstwagen: wagen }))).toBe(596_82);
    const ohneWege = (dienstwagen: LohnStammdaten["dienstwagen"], wege: number, mehr: Partial<LohnabrechnungEingabe> = {}) => {
      expect(gepfaendet(rechne({ pfaendungen: [P], ...mehr }, { dienstwagen }))).toBe(siebenZehntel(rechne(mehr, { dienstwagen }).netto - wege));
    };
    // Auch der Teil mit 15 % Pauschalsteuer
    ohneWege({ ...wagen, zusatz: { ...OHNE_WAGENZUSATZ, pauschal15: true } }, 240_00);
    // 10 Fahrten mit 0,002 % je Kilometer
    const fahrten = { tage: [1, 2, 5, 6, 7, 8, 9, 12, 13, 14], vorher: 0, kmPrivat: 0, kmWege: 0 };
    ohneWege({ ...wagen, zusatz: { ...OHNE_WAGENZUSATZ, wege: "fahrten" } }, 160_00, { dienstwagenFahrten: fahrten });
    // Fahrtenbuch mit 0,50 € je Kilometer
    const buch = { ...wagen, zusatz: { ...OHNE_WAGENZUSATZ, fahrtenbuch: { kosten: 5000, netto: 4200 } } };
    ohneWege(buch, 200_00, { dienstwagenFahrten: { tage: [], vorher: 0, kmPrivat: 600, kmWege: 400 } });
  });

  it("rechnet auch, wenn nur Unpfändbares kommt oder umgewandelt wird", () => {
    // Urlaubsgeld nach dem Austritt: Es gibt nichts zu pfänden
    const danach = rechne({ posten: [bezug("urlaubsgeld", 800_00)], pfaendungen: [P], ...STAND }, { austritt: "2026-09-30" });
    expect(gepfaendet(danach)).toBe(0);
    const vorsorge = [{ ...VORSORGE, umwandlung: 500_00, einmalzahlung: true }];
    // 500 € gehen in die Betriebsrente, der Rest des Urlaubsgelds ist unpfändbar (BAG vom 14.10.2021, 8 AZR 96/20)
    const ausUrlaub = rechne({ posten: [bezug("urlaubsgeld", 800_00)], pfaendungen: [P], ...STAND }, { vorsorge });
    expect(gepfaendet(ausUrlaub)).toBe(siebenZehntel(rechne().netto));
    // Von 1.000 € Weihnachtsgeld bleiben nach der Umwandlung 500 €, weniger als die 795 € der Nr. 4
    const ausWeihnachten = rechne({ posten: [bezug("weihnachtsgeld", 1000_00)], pfaendungen: [P], ...STAND }, { vorsorge });
    expect(gepfaendet(ausWeihnachten)).toBe(siebenZehntel(rechne().netto));
    // Überstunden zur Hälfte, davon 280 € umgewandelt: Es bleibt immer genug für die Umwandlung
    const knapp = rechne(
      { entgelt: 100_00, posten: [bezug("ueberstunden", null, 20_00, 20_00)], pfaendungen: [P] },
      { vorsorge: [{ ...VORSORGE, umwandlung: 320_00 }] },
    );
    expect(gepfaendet(knapp)).toBe(0);
  });

  it("nimmt feste Beträge, wo sich das Netto nicht rechnen lässt", () => {
    const fest = [{ ...P, betrag: 250_00 }];
    const selbst = { ...PERSON, art: "ggf" as const, monatsgehalt: 6000_00 };
    // Freiwillig gesetzlich versichert: Die eigenen Beiträge kennt die Abrechnung nicht (§ 850e Nr. 1 Satz 2 ZPO)
    const ggf = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", pfaendungen: [P], stammdaten: selbst });
    expect(!ggf.ok && ggf.meldung).toContain("§ 850e Nr. 1 Satz 2 ZPO");
    expect(gepfaendet(rechne({ pfaendungen: fest }, selbst))).toBe(250_00);
    const kv = { art: "privat", basisbeitrag: 700_00, arbeitgeberzuschuss: 0 } as const;
    const privat = rechne({}, { ...selbst, kv }).netto - 700_00;
    expect(gepfaendet(rechne({ pfaendungen: [{ ...P, art: "unterhalt", freibetrag: 1500_00 }] }, { ...selbst, kv }))).toBe(privat - 1500_00);
    const werk = { versorgungswerk: { name: "Versorgungswerk", firmenzahler: false } };
    const ohneBetrag = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", pfaendungen: [P], stammdaten: { ...PERSON, ...werk } });
    expect(!ohneBetrag.ok && ohneBetrag.meldung).toContain("Versorgungswerk");
    const mitBetrag = rechne({ pfaendungen: fest }, werk);
    expect(gepfaendet(mitBetrag)).toBe(250_00);
    expect(mitBetrag.hinweise.join(" ")).not.toContain("Nach der Tabelle");
    // Vor Juli 2025 fehlen die Freigrenzen, ein fester Betrag braucht sie nicht
    const frueher = pfaendungenImMonat(fest, { ...LOHN, netto: null }, 2025, 6);
    expect(frueher.ok && frueher.posten.map((p) => p.betrag)).toEqual([-250_00]);
  });

  it("gibt den Gläubigern ihren Anteil trotz eines Abschlags (BAG vom 11.2.1987, 4 AZR 144/86)", () => {
    const ohne = rechne({ pfaendungen: [P] });
    expect(gepfaendet(ohne)).toBe(519_82);
    const mit = rechne({ posten: [bezug("abschlag", 1000_00)], pfaendungen: [P] });
    expect(gepfaendet(mit)).toBe(519_82);
    expect(mit.auszahlung).toBe(ohne.auszahlung - 1000_00);
    // Schon mehr gezahlt, als der Person bleibt: Der Gläubiger bekommt alles, der Rest wird Vorschuss
    const zuViel = rechne({ posten: [bezug("abschlag", 1900_00)], pfaendungen: [P] });
    expect(gepfaendet(zuViel)).toBe(519_82);
    expect(zuViel.auszahlung).toBe(0);
    expect(vorschussWirkung(zuViel.bestandteile)).toBe(1900_00 - ohne.auszahlung);
    expect(zuViel.hinweise.join(" ")).toContain("Der Abschlag mindert nicht");
  });

  it("lässt einen als unpfändbar gekennzeichneten Bezug außen vor, auch bei Unterhalt (§§ 850a Nr. 3, 851 ZPO)", () => {
    const zulage = { ...bezug("zulage", 200_00), unpfaendbar: true } as const;
    expect(gepfaendet(rechne({ posten: [zulage], pfaendungen: [P] }))).toBe(siebenZehntel(rechne().netto));
    const unterhalt = { ...P, art: "unterhalt", freibetrag: 1400_00 } as const;
    expect(gepfaendet(rechne({ posten: [zulage], pfaendungen: [unterhalt] }))).toBe(rechne().netto - 1400_00);
  });

  it("nennt eigene Beiträge zur Krankenkasse, die in der Abrechnung fehlen", () => {
    const student = versicherungImMonat(
      { art: "beschaeftigt", gruppe: "werkstudent", rente: { art: "", verzichtAb: null }, versorgungswerk: null, geburtsdatum: "2002-05-05" },
      2026,
      10,
    );
    const r = rechne({ pfaendungen: [P] }, { versicherung: student! });
    expect(r.hinweise.join(" ")).toContain("keine Beiträge der Person zur Krankenkasse");
    expect(rechne({ pfaendungen: [P] }).hinweise.join(" ")).not.toContain("keine Beiträge der Person");
  });
});
