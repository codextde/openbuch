import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnDienstwagen, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { bescheinigungZeilen } from "./bescheinigung-zeilen.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { type DienstwagenZusatz, methodenwechsel, OHNE_WAGENZUSATZ, umsatzDerSachbezuege, wagenImMonat, wagenZusatzFehler } from "./lohn-dienstwagen.ts";

const wagen = (zusatz: Partial<DienstwagenZusatz>, weiteres: Partial<LohnDienstwagen> = {}): LohnDienstwagen => ({
  listenpreis: 40_000_00,
  antrieb: "verbrenner",
  entfernungKm: 25,
  ab: "2026-01-01",
  bis: null,
  zusatz: { ...OHNE_WAGENZUSATZ, ...zusatz },
  ...weiteres,
});
const tage = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const monat = (d: LohnDienstwagen, jahr = 2026, f: Parameters<typeof wagenImMonat>[2] = null) => {
  const r = wagenImMonat(d, jahr, f);
  if (!r.ok) throw new Error(r.meldung);
  return r.monat;
};

describe("Listenpreis von Elektro- und Hybridautos", () => {
  // BMF v. 5.11.2021, BStBl I S. 2205, Beispiel 5: 35.326 €, ein Viertel sind 8.831,50 €, abgerundet 8.800 €
  it("rechnet mit einem Viertel, erst geteilt und dann abgerundet", () => {
    const elektro = wagen({ anschaffung: "2020-03-01", satz: 25 }, { listenpreis: 35_326_00, antrieb: "elektro", entfernungKm: 0 });
    expect(monat(elektro)).toMatchObject({ privat: 88_00, wege: 0 });
  });

  it("nimmt für die Wege denselben Bruchteil und für die Umsatzsteuer den vollen Listenpreis", () => {
    const d = wagen({ anschaffung: "2026-02-01", satz: 25 }, { listenpreis: 60_000_00, antrieb: "elektro", entfernungKm: 10 });
    // 1 % von 15.000 € und 0,03 % je km; Umsatzsteuer aus 600 € und 180 €
    expect(monat(d)).toMatchObject({ privat: 150_00, wege: 45_00, umsatz: { steuer: 124_54, basis: 655_46 } });
  });

  it.each([
    ["elektro", 100_000_00, "2025-07-01", 25, true],
    ["elektro", 100_000_00, "2025-06-30", 25, false],
    ["elektro", 100_000_00, "2025-06-30", 50, true],
    ["elektro", 50_000_00, "2026-01-01", 50, false],
    ["elektro", 30_000_00, "2018-12-31", 50, false],
    ["hybrid", 50_000_00, "2026-01-01", 50, true],
    ["hybrid", 50_000_00, "2026-01-01", 100, true],
    ["hybrid", 50_000_00, "2026-01-01", 25, false],
    ["verbrenner", 50_000_00, "2026-01-01", 50, false],
  ] as const)("%s, %i Cent, angeschafft %s, Satz %i: erlaubt %s", (antrieb, listenpreis, anschaffung, satz, gilt) => {
    expect(wagenZusatzFehler(wagen({ anschaffung, satz }, { antrieb, listenpreis })) === null).toBe(gilt);
  });

  it("verlangt den Tag der Anschaffung", () => {
    expect(wagenImMonat({ ...wagen({}), antrieb: "elektro" }, 2026, null)).toMatchObject({ ok: false });
    expect(wagenImMonat({ listenpreis: 40_000_00, antrieb: "hybrid", entfernungKm: 0, ab: "2026-01-01", bis: null }, 2026, null)).toMatchObject({ ok: false });
  });
});

describe("Umsatzsteuer nach UStAE 15.23 Abs. 11", () => {
  it("Beispiel 1: 30.000 € Listenpreis, 10 km, Privatfahrten und Wege", () => {
    const u = monat(wagen({}, { listenpreis: 30_000_00, entfernungKm: 10 })).umsatz;
    // 3.600 € und 1.080 € im Jahr als Bruttowert
    expect(12 * (u.basis + u.steuer)).toBe(4_680_00);
    expect(u.steuer).toBe(Math.round((390_00 * 19) / 119));
  });

  it("Beispiel 2: Fahrtenbuch, 7.000 von 20.000 km bei 9.000 € Nettokosten", () => {
    // 45 Cent netto je Kilometer
    const d = wagen({ fahrtenbuch: { kosten: 53_00, netto: 45_00 } });
    expect(monat(d, 2026, { tage: [], vorher: 0, kmPrivat: 3_400, kmWege: 3_600 }).umsatz).toEqual({ basis: 3_150_00, steuer: 598_50 });
  });
});

describe("Wege", () => {
  // BMF v. 3.3.2022, BStBl I S. 232, Rn. 13, Beispiel 1
  it.each([
    [14, 0, 14],
    [19, 84, 19],
    [4, 179, 1],
  ])("Einzelbewertung: %i Tage nach %i im Jahr zählen als %i", (n, vorher, gezaehlt) => {
    const m = monat(wagen({ wege: "fahrten" }), 2026, { tage: tage(n), vorher, kmPrivat: 0, kmWege: 0 });
    // 0,002 % von 40.000 € mal 25 km sind 20 € je Fahrt
    expect(m).toMatchObject({ fahrten: gezaehlt, wege: gezaehlt * 20_00, privat: 400_00 });
  });

  it("braucht für die Einzelbewertung die Tage, auch wenn es keine waren", () => {
    expect(wagenImMonat(wagen({ wege: "fahrten" }), 2026, null)).toMatchObject({ ok: false, meldung: expect.stringContaining("fehlen die Tage") });
    expect(monat(wagen({ wege: "fahrten" }), 2026, { tage: [], vorher: 0, kmPrivat: 0, kmWege: 0 }).wege).toBe(0);
  });

  // BMF v. 18.11.2021, BStBl I S. 2315, Beispiel 14: 40.000 €, 25 km, 300 € Vorteil, davon 116,25 € mit 15 %
  it("versteuert die Wege bis zur Entfernungspauschale mit 15 %", () => {
    expect(monat(wagen({ pauschal15: true }), 2021)).toMatchObject({ wege: 300_00, pauschal: 116_25 });
    // Seit 2026 38 Cent ab dem ersten Kilometer: 15 × 25 × 0,38 €
    expect(monat(wagen({ pauschal15: true }))).toMatchObject({ wege: 300_00, pauschal: 142_50 });
  });

  // Rz. 41: 3/5 von 15 Tagen bei einer 3-Tage-Woche; Rz. 40: bei der Einzelbewertung die erklärten Tage
  it("zählt bei weniger Tagen in der Woche und bei einzelnen Fahrten weniger Tage", () => {
    expect(monat(wagen({ pauschal15: true, wochentage: 3 })).pauschal).toBe(9 * 25 * 38);
    const einzeln = monat(wagen({ pauschal15: true, wege: "fahrten" }), 2026, { tage: tage(4), vorher: 0, kmPrivat: 0, kmWege: 0 });
    expect(einzeln).toMatchObject({ wege: 80_00, pauschal: 38_00 });
  });

  it("bewertet ohne Privatfahrten nur die Wege", () => {
    expect(monat(wagen({ privat: false }))).toMatchObject({ privat: 0, wege: 300_00 });
    expect(wagenZusatzFehler(wagen({ privat: false }, { entfernungKm: 0 }))).toContain("keinen Sachbezug");
  });
});

describe("Nutzungsentgelt (BMF v. 3.3.2022, Rn. 52 bis 56)", () => {
  it("mindert erst die Privatfahrten, dann die Wege, höchstens bis null", () => {
    expect(monat(wagen({ nutzungsentgelt: 150_00 }))).toMatchObject({ privat: 250_00, wege: 300_00, angerechnet: 150_00 });
    expect(monat(wagen({ nutzungsentgelt: 500_00 }))).toMatchObject({ privat: 0, wege: 200_00 });
    expect(monat(wagen({ nutzungsentgelt: 900_00 }))).toMatchObject({ privat: 0, wege: 0, angerechnet: 700_00, umsatz: { basis: 756_30, steuer: 143_70 } });
  });
});

describe("Fahrtenbuch", () => {
  it("rechnet mit den Kosten je Kilometer, bis zur Jahresabrechnung vorläufig mit 0,001 % des Listenpreises (Rn. 31)", () => {
    const f = { tage: [], vorher: 0, kmPrivat: 300, kmWege: 500 };
    expect(monat(wagen({ fahrtenbuch: { kosten: 42_37, netto: 36_10 } }), 2026, f)).toMatchObject({ privat: 127_11, wege: 211_85 });
    expect(monat(wagen({ fahrtenbuch: { kosten: null, netto: null } }), 2026, f)).toMatchObject({ privat: 120_00, wege: 200_00 });
  });

  it("nimmt Kosten nur mit und ohne Umsatzsteuer und nicht neben einem Nutzungsverbot", () => {
    expect(wagenZusatzFehler(wagen({ fahrtenbuch: { kosten: 42_37, netto: null } }))).toContain("mit und ohne Umsatzsteuer");
    expect(wagenZusatzFehler(wagen({ fahrtenbuch: { kosten: null, netto: null }, privat: false }))).toContain("Rn. 27");
  });
});

describe("Wechsel der Methode im Jahr (Rn. 13 Buchst. f, Rn. 41)", () => {
  const [monatlich, einzeln] = [wagen({}), wagen({ wege: "fahrten" })];
  const buch = wagen({ fahrtenbuch: { kosten: null, netto: null } });
  const wechsel = (ab: string, erst: LohnDienstwagen, dann: LohnDienstwagen) =>
    methodenwechsel([
      { gueltigAb: "2026-01-01", dienstwagen: erst },
      { gueltigAb: ab, dienstwagen: dann },
    ]);
  it("geht nur zum Jahreswechsel, mit einem neuen Wagen auch zum Fahrtenbuch", () => {
    expect(wechsel("2026-07-01", monatlich, einzeln)).toBe(2026);
    expect(wechsel("2027-01-01", monatlich, einzeln)).toBeNull();
    expect(wechsel("2026-07-01", monatlich, { ...einzeln, listenpreis: 50_000_00 })).toBe(2026);
    expect(wechsel("2026-07-01", monatlich, buch)).toBe(2026);
    expect(wechsel("2026-07-01", monatlich, { ...buch, listenpreis: 50_000_00 })).toBeNull();
    expect(wechsel("2026-07-01", { ...monatlich, bis: "2025-12-31" }, einzeln)).toBeNull();
  });
});

describe("in der Abrechnung", () => {
  const PERSON: LohnStammdaten = {
    art: "beschaeftigt",
    monatsgehalt: 4_000_00,
    eintritt: "2024-01-01",
    austritt: null,
    steuerklasse: 1,
    faktor: 1000,
    kinderfreibetraege: 0,
    konfession: null,
    kv: { art: "gesetzlich", zusatzbeitrag: 290 as never },
    pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
    umlagen: { u1: null, u2: 44 as never },
    minijob: { rvBefreit: false, pauschsteuer: false },
  };
  const abrechnung = (dienstwagen: LohnDienstwagen, art: LohnStammdaten["art"] = "beschaeftigt") => {
    const r = lohnabrechnung({ jahr: 2026, monat: 6, bundesland: "BY", stammdaten: { ...PERSON, art, dienstwagen } });
    if (!r.ok) throw new Error(r.meldung);
    return r;
  };
  const buchung = (r: ReturnType<typeof abrechnung>, kleinunternehmer = false) => {
    const b = lohnBuchung({ ...r, art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 }, "SKR03", "gmbh", {
      sachbezugKfz: r.sachbezugKfz,
      fahrtkostenzuschuss: 0,
      kleinunternehmer,
    });
    if (!b.ok) throw new Error(b.meldung);
    return b.lines;
  };
  const summe = (lines: ReturnType<typeof buchung>) => lines.reduce((s, l) => s + l.debit - l.credit, 0);

  it("lässt den pauschal versteuerten Teil der Wege aus Steuer und Beiträgen und nennt ihn in Zeile 18", () => {
    const r = abrechnung(wagen({ pauschal15: true }));
    expect(r).toMatchObject({ brutto: 4_700_00, steuerBrutto: 4_557_50, svBrutto: 4_557_50, sachbezugKfz: 700_00 });
    expect(bescheinigungZeilen(r.bestandteile)).toEqual({ 18: 142_50 });
    const [pauschal] = r.bestandteile.flatMap((b) => (b.pauschal ? [b.pauschal] : []));
    expect(pauschal).toMatchObject({ satz: 1500, lohnsteuer: 21_37 });
    expect(r.auszahlung).toBe(r.netto - 700_00);
    expect(summe(buchung(r))).toBe(0);
  });

  it("behält das Nutzungsentgelt aus dem Netto ein und bucht den vollen Wert als Umsatz", () => {
    const r = abrechnung(wagen({ nutzungsentgelt: 150_00 }));
    expect(r.brutto).toBe(4_550_00);
    expect(r.auszahlung).toBe(r.netto - 550_00 - 150_00);
    const lines = buchung(r);
    expect(summe(lines)).toBe(0);
    expect(lines.find((l) => l.account === "4152")).toMatchObject({ debit: 550_00 });
    expect(lines.find((l) => l.account === "8611")).toMatchObject({ credit: 588_24, taxCode: "USt19" });
    expect(lines.find((l) => l.account === "1776")).toMatchObject({ credit: 111_76 });
  });

  it("nimmt ein selbst gezahltes Nutzungsentgelt nur aus dem Vorteil", () => {
    const r = abrechnung(wagen({ nutzungsentgelt: 700_00, direkt: true }));
    expect(r).toMatchObject({ brutto: 4_000_00, sachbezugKfz: 0 });
    expect(r.auszahlung).toBe(r.netto);
    expect(umsatzDerSachbezuege(r.bestandteile)).toEqual({ basis: 588_24, steuer: 111_76 });
    expect(summe(buchung(r))).toBe(0);
  });

  it("bucht beim Elektroauto den Umsatz aus dem vollen Listenpreis, als Kleinunternehmer ohne Steuer", () => {
    const r = abrechnung(wagen({ anschaffung: "2026-01-01", satz: 25 }, { antrieb: "elektro" }));
    expect(r.sachbezugKfz).toBe(175_00);
    const lines = buchung(r);
    expect(summe(lines)).toBe(0);
    expect(lines.find((l) => l.account === "4152")).toMatchObject({ debit: 700_00 });
    expect(lines.find((l) => l.account === "8611")).toMatchObject({ credit: 588_24 });
    const ohne = buchung(r, true);
    expect(summe(ohne)).toBe(0);
    expect(ohne.find((l) => l.account === "8614")).toMatchObject({ credit: 700_00, taxCode: null });
  });

  it("meldet fehlende Fahrten und zählt sie zum regelmäßigen Entgelt", () => {
    const stammdaten = { ...PERSON, dienstwagen: wagen({ wege: "fahrten" }) };
    expect(lohnabrechnung({ jahr: 2026, monat: 6, bundesland: "BY", stammdaten })).toMatchObject({ ok: false, grund: "ungueltig" });
    const r = lohnabrechnung({
      jahr: 2026,
      monat: 6,
      bundesland: "BY",
      stammdaten,
      dienstwagenFahrten: { tage: [1, 2, 3], vorher: 0, kmPrivat: 0, kmWege: 0 },
    });
    expect(r).toMatchObject({ ok: true, brutto: 4_460_00 });
  });
});
