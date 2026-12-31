import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { bescheinigungZeilen } from "./bescheinigung-zeilen.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import type { Cents } from "../money.ts";
import { dlsLohnarten } from "./dls-lohnarten.ts";
import { OHNE_WAGENZUSATZ } from "./lohn-dienstwagen.ts";
import type { LohnPfaendung } from "./lohn-pfaendung.ts";
import { type Rentenart, versicherungImMonat } from "./lohn-versicherung.ts";
import type { LohnVorsorge } from "./lohn-vorsorge.ts";

/*
 * Fälle, in denen sich zwei Themen im selben Monat treffen. Beim Kurzarbeitergeld ist die Zeile der Tabelle der Bundesagentur für 2026
 * (kug050) der Maßstab: Klasse III, Leistungssatz 1, 2.500 € Soll und 1.250 € Ist ergeben 1.340,00 − 675,36 = 664,64 €.
 */

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 2500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 3,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const KUG = 664_64;
const kurz = (ausfall: number, sollStunden: number, steuerklasse: 1 | 3 = 3) =>
  ({ steuerklasse, faktor: 1000, leistungssatz: 1, ohneSteuer: false, istZusatz: 0, krank: 0, ausfall, sollStunden }) as const;
const WAGEN = { listenpreis: 40000_00, antrieb: "verbrenner", entfernungKm: 20, ab: "2026-01-01", bis: null } as const;
const VORSORGE: LohnVorsorge = {
  ...{ id: "22222222-2222-4222-8222-222222222222", weg: "direktversicherung", anbieter: "Muster Leben", vertragsnummer: "DV 1", ab: "2026-01-01", bis: null },
  ...{ abstand: 1, umwandlung: 100_00, einmalzahlung: false, zuschuss: 1500, arbeitgeber: 0, foerderung: false, beitrag2016: 0 },
  ...{ ruht: false, lastschrift: false, iban: "", zweck: "" },
};
const P: LohnPfaendung = {
  ...{ id: "11111111-1111-4111-8111-111111111111", art: "pfaendung", glaeubiger: "Muster Inkasso", zugestelltAm: "2026-08-01" },
  ...{ unterhaltspflichten: 0, freibetrag: null, betrag: null, offen: null },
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
const bezug = (key: LohnartKey, betrag: Cents | null, menge: number | null = null, satz: Cents | null = null, grundlohn: Cents = 16_00) => {
  const r = lohnposten(key, LOHNARTEN[key], { betrag, menge, satz }, grundlohn);
  if (!r.ok) throw new Error(r.meldung);
  return r.posten;
};
const versuch = (person: Partial<LohnStammdaten>, mehr: Partial<LohnabrechnungEingabe> = {}) =>
  lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", ...mehr, stammdaten: { ...PERSON, ...person } });

/** Jede Abrechnung geht auch als Buchung und in der Digitalen LohnSchnittstelle auf */
const gerechnet: { jahr: number; r: Extract<ReturnType<typeof versuch>, { ok: true }>; stammdaten: LohnStammdaten }[] = [];
function rechne(person: Partial<LohnStammdaten>, mehr: Partial<LohnabrechnungEingabe> = {}) {
  const r = versuch(person, mehr);
  if (!r.ok) throw new Error(r.meldung);
  gerechnet.push({ jahr: mehr.jahr ?? 2026, r, stammdaten: { ...PERSON, ...person } });
  return r;
}
const lohnartVon = (r: ReturnType<typeof rechne>, key: string) => r.bestandteile.filter((b) => b.lohnart === key).reduce((s, b) => s + b.betrag, 0);

describe("Kurzarbeit mit Verträgen und Zuschlägen", () => {
  it("zählt den Dienstwagen im Soll und im Ist", () => {
    // 2.400 € Gehalt und 100 € Wagen; 75 von 144 Stunden fallen aus, es bleiben 1.150 € und der Wagen
    const r = rechne({ monatsgehalt: 2400_00, dienstwagen: { ...WAGEN, listenpreis: 10000_00, entfernungKm: 0 } }, { kurzarbeit: kurz(75_00, 144_00) });
    expect(r.sv.kurzarbeit).toMatchObject({ soll: 2500_00, ist: 1250_00, kug: KUG });
    // 80 % von 1.250 € sind 1.000 €: Rentenversicherung 116,25 € und 186 € allein vom Betrieb
    expect(r.sv.bemessung.rvAv).toBe(2250_00);
    expect(r.sv.rv).toEqual({ an: 116_25, ag: 302_25 });
    expect(r.auszahlung).toBe(r.netto - 100_00 + KUG);
  });

  it("nimmt die Umwandlung in die Betriebsrente aus Soll und Ist", () => {
    // 2.600 € Gehalt, 100 € umgewandelt; 75 von 156 Stunden fallen aus: 1.350 € weniger 100 €
    const r = rechne({ monatsgehalt: 2600_00, vorsorge: [VORSORGE] }, { kurzarbeit: kurz(75_00, 156_00) });
    expect([r.steuerBrutto, r.svBrutto]).toEqual([1250_00, 1250_00]);
    expect(r.sv.kurzarbeit).toMatchObject({ soll: 2500_00, ist: 1250_00, kug: KUG });
    expect(r.bestandteile.find((b) => b.dritte)?.dritte?.betrag).toBe(115_00);
    expect(r.auszahlung).toBe(r.netto + KUG);
    // Ohne Lohn gibt es nichts umzuwandeln, das Kurzarbeitergeld bleibt ganz
    const ohneLohn = rechne({ monatsgehalt: 2600_00, vorsorge: [VORSORGE] }, { kurzarbeit: kurz(156_00, 156_00) });
    expect(ohneLohn.bestandteile.some((b) => b.dritte)).toBe(false);
    expect(ohneLohn.auszahlung).toBe(ohneLohn.sv.kurzarbeit!.kug);
  });

  it("lässt steuerfreie Zuschläge für die Arbeit außerhalb von Soll und Ist", () => {
    // Zehn Nachtstunden mit 25 % von 16 €
    const nacht = rechne({}, { kurzarbeit: kurz(80_00, 160_00), posten: [bezug("nachtzuschlag", null, 10_00, 4_00)] });
    expect(nacht.sv.kurzarbeit).toMatchObject({ soll: 2500_00, ist: 1250_00, kug: KUG });
    expect(nacht.auszahlung).toBe(nacht.netto + KUG);
    expect([nacht.brutto, nacht.steuerBrutto, nacht.svBrutto]).toEqual([1290_00, 1250_00, 1250_00]);
    // Grundlohn 30 €: Von 75 € sind 12,50 € beitragspflichtig, weil beitragsfrei nur 25 € je Stunde zählen
    const hoch = rechne({}, { kurzarbeit: kurz(80_00, 160_00), posten: [bezug("nachtzuschlag", null, 10_00, 7_50, 30_00)] });
    expect(hoch.sv.kurzarbeit).toMatchObject({ soll: 2512_50, ist: 1262_50 });
  });

  it("nimmt bei einer hohen Teilrente ab 2027 den ermäßigten Satz auch auf das fiktive Entgelt", () => {
    const rente = { art: "teilrente_hoch", verzichtAb: null } as const;
    const angaben = { art: "beschaeftigt", gruppe: "", rente, versorgungswerk: null, geburtsdatum: "1964-02-02" } as const;
    const person = { versicherung: versicherungImMonat(angaben, 2027, 3)! };
    const r = rechne(person, { jahr: 2027, monat: 3, kurzarbeit: kurz(80_00, 160_00), geburtsdatum: "1964-02-02" });
    // 1.000 € mal 14,0 % statt 14,6 % (§ 243 SGB V)
    expect(r.sv.fiktiv).toMatchObject({ kv: 1000_00, beitraege: { kv: 140_00, rv: 186_00 } });
    expect(r.sv.kv).toEqual({ an: 87_50, ag: 227_50 });
  });

  it.each<[string, "" | "azubi" | "werkstudent", Rentenart | "", string, RegExp]>([
    ["Werkstudent", "werkstudent", "", "2003-03-03", /§§ 27 und 28 SGB III/],
    ["Auszubildende", "azubi", "", "2006-03-03", /§ 19 Abs\. 1 Nr\. 2 BBiG/],
    ["volle Altersrente vor der Regelaltersgrenze", "", "altersvollrente", "1962-03-03", /§ 107 Abs\. 2/],
    ["Regelaltersgrenze erreicht", "", "keine", "1955-03-03", /§§ 27 und 28 SGB III/],
    ["volle Erwerbsminderung", "", "erwerbsminderung", "1980-03-03", /§§ 27 und 28 SGB III/],
  ])("gibt kein Kurzarbeitergeld: %s", (_, gruppe, art, geburtsdatum, grund) => {
    const v = versicherungImMonat({ art: "beschaeftigt", gruppe, rente: { art, verzichtAb: null }, versorgungswerk: null, geburtsdatum }, 2026, 10)!;
    const r = versuch({ versicherung: v }, { kurzarbeit: kurz(80_00, 160_00), geburtsdatum });
    expect(!r.ok && r.meldung).toMatch(grund);
  });
});

describe("Kurzarbeit mit Pfändung", () => {
  // 7.000 € zur Hälfte: Steuer und Beiträge der Person sind wie bei 3.500 € Gehalt, davon sind 519,82 € pfändbar
  const person = { monatsgehalt: 7000_00, steuerklasse: 1 } as const;
  const halb = kurz(80_00, 160_00, 1);

  it("pfändet nur aus dem Lohn und sagt, wann das Kurzarbeitergeld dazugehört", () => {
    const r = rechne(person, { kurzarbeit: halb, pfaendungen: [P] });
    const voll = rechne({ steuerklasse: 1, monatsgehalt: 3500_00 }, { pfaendungen: [P] });
    expect(lohnartVon(r, "pfaendung")).toBe(-519_82);
    expect(r.auszahlung).toBe(voll.auszahlung + r.sv.kurzarbeit!.kug);
    expect(r.hinweise.join(" ")).toContain("§ 850e Nr. 2a ZPO");
    // Ohne Lohn bleibt das Kurzarbeitergeld ganz; nennt es der Beschluss, gilt der eingetragene Betrag
    const ohneLohn = { ...halb, ausfall: 160_00 };
    expect(lohnartVon(rechne(person, { kurzarbeit: ohneLohn, pfaendungen: [P] }), "pfaendung")).toBe(0);
    expect(lohnartVon(rechne(person, { kurzarbeit: ohneLohn, pfaendungen: [{ ...P, betrag: 300_00 }] }), "pfaendung")).toBe(-300_00);
  });

  it("zählt daneben den Dienstwagen ohne Wege, die Umwandlung nicht und Zuschläge nicht", () => {
    // Wie das Beispiel ohne Kurzarbeit: 3.500 €, 1 % von 40.000 € und 20 km ergeben 596,82 €
    const wagen = rechne({ ...person, dienstwagen: WAGEN }, { kurzarbeit: halb, pfaendungen: [P] });
    expect(lohnartVon(wagen, "pfaendung")).toBe(-596_82);
    // 7.200 € zur Hälfte sind 3.600 €, 100 € davon gehen in die Betriebsrente (BAG, 8 AZR 96/20)
    const vorsorge = rechne({ ...person, monatsgehalt: 7200_00, vorsorge: [VORSORGE] }, { kurzarbeit: halb, pfaendungen: [P] });
    expect(lohnartVon(vorsorge, "pfaendung")).toBe(-519_82);
    const nacht = rechne(person, { kurzarbeit: halb, pfaendungen: [P], posten: [bezug("nachtzuschlag", null, 10_00, 4_00)] });
    expect(lohnartVon(nacht, "pfaendung")).toBe(-519_82);
  });
});

describe("Bezug zum Ausland mit Dienstwagen", () => {
  it("stellt den Dienstwagen mit dem Lohn frei, Zeile 16a statt 3", () => {
    const r = rechne({ monatsgehalt: 5000_00, dienstwagen: WAGEN, ausland: { art: "dba", staat: "FR" } });
    expect([r.lohnsteuer, r.steuerBrutto, r.pauschalBrutto]).toEqual([0, 0, 0]);
    // 5.000 € und 640 € für den Wagen; 9,3 % Rentenversicherung davon
    expect(bescheinigungZeilen(r.bestandteile)).toEqual({ "16a": 5640_00 });
    expect(r.sv.rv.an).toBe(524_52);
    expect(r.auszahlung).toBe(5000_00 - r.sv.arbeitnehmer);
    // Pauschal versteuerte Wege gibt es daneben nicht: Auch die 15 % entfielen
    const pauschal = versuch({ dienstwagen: { ...WAGEN, zusatz: { ...OHNE_WAGENZUSATZ, pauschal15: true } }, ausland: { art: "dba", staat: "FR" } });
    expect(pauschal.ok).toBe(false);
  });

  it("begrenzt die Steuer für Grenzgänger aus der Schweiz auf 4,5 % vom Lohn mit Dienstwagen", () => {
    const r = rechne({ monatsgehalt: 6000_00, steuerklasse: 1, dienstwagen: WAGEN, ausland: { art: "schweiz", staat: "CH", grenzgaenger: true } });
    expect([r.steuerBrutto, r.lohnsteuer + r.soli]).toEqual([6640_00, 298_80]);
  });

  it("gibt weder Aktivrente noch Förderbetrag auf freigestellten Lohn", () => {
    const rente = { art: "keine", verzichtAb: null } as const;
    const v = versicherungImMonat({ art: "beschaeftigt", gruppe: "", rente, versorgungswerk: null, geburtsdatum: "1955-03-03" }, 2026, 10)!;
    const r = rechne({ versicherung: v, ausland: { art: "ate", staat: "DE" } }, { geburtsdatum: "1955-03-03" });
    expect(bescheinigungZeilen(r.bestandteile)).toEqual({ "16b": 2500_00 });
    expect(r.bestandteile.some((b) => b.aktivrente)).toBe(false);
    const foerderung = versuch({ vorsorge: [{ ...VORSORGE, arbeitgeber: 50_00, foerderung: true }], ausland: { art: "dba", staat: "FR" } });
    expect(!foerderung.ok && foerderung.meldung).toContain("§ 100 Abs. 3 Nr. 1 EStG");
  });
});

describe("Urlaubsabgeltung mit Betriebsrente", () => {
  // Fünf Tage zu 3.500 € mal 3 durch 65 Arbeitstage
  const abgeltung = bezug("urlaubsabgeltung", 807_69);

  it("rechnet sie neben der Umwandlung ganz mit Steuer, Beiträgen und Pfändung", () => {
    const person = { monatsgehalt: 3500_00, steuerklasse: 1, austritt: "2026-10-31", vorsorge: [VORSORGE] } as const;
    const r = rechne(person, { posten: [abgeltung], pfaendungen: [P], ...STAND });
    expect([r.steuerBrutto, r.svBrutto]).toEqual([4207_69, 4207_69]);
    // Pfändbar wie anderer Lohn (BAG vom 28.8.2001, 9 AZR 611/99): 7/10 über 1.587,40 €, ohne Unterhaltspflichten
    const netto = Math.floor(rechne(person, { posten: [abgeltung], ...STAND }).netto / 10_00) * 10_00;
    expect(lohnartVon(r, "pfaendung")).toBe(-Math.round(((netto - 1587_40) * 7) / 10));
  });

  it("wandelt nach dem Austritt nichts mehr um", () => {
    const r = rechne({ monatsgehalt: 3500_00, steuerklasse: 1, austritt: "2026-09-30", vorsorge: [VORSORGE] }, { posten: [abgeltung], ...STAND });
    expect(r.svBrutto).toBe(807_69);
    expect(r.bestandteile.some((b) => b.dritte)).toBe(false);
  });
});

describe("Buchung und Lohnarten der Schnittstelle", () => {
  it("geht für jeden dieser Monate auf, und keine Nummer steht für zweierlei", () => {
    // Dazu, was in keinem der Fälle vorkommt: Aktivrente, Förderbetrag, Versorgungswerk, Fahrrad, pauschale Wege
    const rente = { art: "keine", verzichtAb: null } as const;
    const nachGrenze = versicherungImMonat({ art: "beschaeftigt", gruppe: "", rente, versorgungswerk: null, geburtsdatum: "1955-03-03" }, 2026, 10)!;
    rechne({ versicherung: nachGrenze }, { geburtsdatum: "1955-03-03" });
    const versorgungswerk = { name: "Versorgungswerk", mitgliedsnummer: "1", firmenzahler: true, iban: "" };
    const befreit = versicherungImMonat({ art: "beschaeftigt", gruppe: "", rente, versorgungswerk, geburtsdatum: "1985-03-03" }, 2026, 10)!;
    rechne({ versicherung: befreit, versorgungswerk: { name: "Versorgungswerk", firmenzahler: true } });
    rechne({ vorsorge: [{ ...VORSORGE, arbeitgeber: 80_00, foerderung: true }] });
    rechne({ vorsorge: [{ ...VORSORGE, arbeitgeber: 400_00 }], dienstwagen: { ...WAGEN, zusatz: { ...OHNE_WAGENZUSATZ, pauschal15: true } } });
    rechne({
      vwl: [
        { id: "33333333-3333-4333-8333-333333333333", institut: "Muster Fonds", ab: "2026-01-01", bis: null, ruht: false, betrag: 40_00, arbeitgeber: 26_59 },
      ],
    });
    const nummern = new Map<string, string>();
    for (const { jahr, r, stammdaten } of gerechnet) {
      const betraege = { art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 } as const;
      const wagen = { sachbezugKfz: r.sachbezugKfz, fahrtkostenzuschuss: 0, kleinunternehmer: true };
      const buchung = lohnBuchung({ ...r, ...betraege }, "SKR04", "gmbh", wagen);
      if (!buchung.ok) throw new Error(buchung.meldung);
      expect(buchung.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
      const zeilen = [...dlsLohnarten({ ...r, jahr, stammdaten, pauschsteuer: r.sv.pauschsteuer }, new Map()).values()];
      const summe = zeilen.reduce((s, z) => {
        const { NBA_Schl: art, Ges_Brutto: brutto } = z.art.werte;
        return s + (brutto === "ja" || art === "1" ? z.betrag : art === "2" ? -z.betrag : 0);
      }, 0);
      expect(summe).toBe(r.auszahlung);
      for (const { art } of zeilen) {
        const text = JSON.stringify(art.werte);
        expect(nummern.get(`${jahr} ${art.nummer}`) ?? text).toBe(text);
        nummern.set(`${jahr} ${art.nummer}`, text);
      }
    }
    expect([...nummern.keys()]).toEqual(
      expect.arrayContaining(["2026 grundlohn-aktivrente", "2026 vorsorge-foerderung", "2026 dienstwagen-pauschal1500", "2026 zuschuss_versorgungswerk"]),
    );
  });
});
