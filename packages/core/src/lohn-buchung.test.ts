import { describe, expect, it } from "vitest";
import { ASSET_ACCOUNTS } from "./afa.ts";
import { ebilanzPosition } from "./ebilanz.ts";
import { postenForSaldo, postenOf } from "./hgb.ts";
import { euerZuordnung } from "./journal-euer.ts";
import { type Bestandteil, lohnabrechnung, type LohnStammdaten, PAUSCHSTEUER_SELBST } from "./lohnabrechnung/index.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "./lohnarten.ts";
import { LOHN_KONTEN, LOHN_SACHBEZUG_KONTEN, lohnBuchung, lohnStornoBuchung, type LohnBuchungsAbrechnung, type LohnSachbezug } from "./lohn-buchung.ts";
import { ledgerManagedAccounts, manualPostingIssues } from "./manual.ts";
import { PAUSCHALE_KONTEN } from "./pauschalen.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, type Kontenrahmen, type PostingLine } from "./posting.ts";
import { carriesForward } from "./vortrag.ts";

/*
 * Buchung einer festgeschriebenen Lohnabrechnung (docs/lohn-buchung.md). Konten aus dem DATEV-Kontenrahmen 2026
 * (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175). Die Beträge kommen aus lohnabrechnung(); die Lohnsteuer des
 * Geschäftsführers (1.289,33 €) ist die des BMF-Steuerrechners (lohnabrechnung.test.ts).
 */

const GGF: LohnStammdaten = {
  art: "ggf",
  monatsgehalt: 6000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: "ev",
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const MINIJOB: LohnStammdaten = { ...GGF, art: "minijob", monatsgehalt: 603_00, konfession: null, umlagen: { u1: 80, u2: 22 } };
const ANGESTELLT: LohnStammdaten = {
  ...GGF,
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 310 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 4 },
  umlagen: { u1: 160, u2: 44 },
};

const GEHALT: Bestandteil = {
  ...{ bezeichnung: "Gehalt", betrag: 0, laufend: true, steuerpflichtig: true, pauschalBesteuert: false, svPflichtig: true, gesamtbrutto: true },
};

function abrechnung(stammdaten: LohnStammdaten): LohnBuchungsAbrechnung {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, geburtsdatum: "1980-04-12", bundesland: "HB", stammdaten });
  if (!r.ok) throw new Error(r.meldung);
  return {
    art: stammdaten.art,
    brutto: r.brutto,
    lohnsteuer: r.lohnsteuer,
    soli: r.soli,
    kirchensteuer: r.kirchensteuer,
    svArbeitnehmer: r.sv.arbeitnehmer,
    svArbeitgeber: r.sv.arbeitgeber,
    pauschsteuer: r.sv.pauschsteuer,
    netto: r.netto,
    auszahlung: r.auszahlung,
  };
}

const zeilen = (lines: PostingLine[]) => lines.map((l) => [l.account, l.debit, l.credit]);

function buche(a: LohnBuchungsAbrechnung, kontenrahmen: Kontenrahmen, rechtsform: "gmbh" | "einzelunternehmen" = "gmbh") {
  const r = lohnBuchung(a, kontenrahmen, rechtsform);
  if (!r.ok) throw new Error(r.meldung);
  return r.lines;
}

describe("Lohnbuchung je Abrechnung", () => {
  it("SKR03: Gesellschafter-Geschäftsführer, Aufwand brutto an Auszahlung und Lohnsteuer, Soli, Kirchensteuer", () => {
    expect(zeilen(buche(abrechnung(GGF), "SKR03"))).toEqual([
      ["4124", 6000_00, 0],
      ["1740", 0, 4594_64],
      ["1741", 0, 1289_33 + 116_03],
    ]);
  });

  it("SKR04: Gesellschafter-Geschäftsführer", () => {
    expect(zeilen(buche(abrechnung(GGF), "SKR04"))).toEqual([
      ["6024", 6000_00, 0],
      ["3720", 0, 4594_64],
      ["3730", 0, 1289_33 + 116_03],
    ]);
  });

  it("SKR04: Lohnsteuer auf 3730, nie auf SKR03 3730 Erhaltene Skonti", () => {
    expect(LOHN_KONTEN.SKR04.verbLohnsteuer).toBe("3730");
    expect(LOHN_KONTEN.SKR03.verbLohnsteuer).toBe("1741");
    expect(ACCOUNTS.SKR03.skontiErhalten).toBe("3730");
    for (const kr of ["SKR03", "SKR04"] as const) {
      expect(buche(abrechnung(GGF), kr).some((l) => l.account === ACCOUNTS[kr].skontiErhalten)).toBe(false);
    }
  });

  it("SKR03: Beschäftigter mit SV, Arbeitgeberanteile und Umlagen als gesetzliche soziale Aufwendungen", () => {
    const a = abrechnung(ANGESTELLT);
    expect(zeilen(buche(a, "SKR03"))).toEqual([
      ["4120", 4000_00, 0],
      ["4130", 937_60, 0],
      ["1740", 0, 2640_17],
      ["1741", 0, 539_83],
      ["1742", 0, 820_00 + 937_60],
    ]);
  });

  it("SKR04: Beschäftigter, auch im Einzelunternehmen", () => {
    expect(zeilen(buche(abrechnung(ANGESTELLT), "SKR04", "einzelunternehmen"))).toEqual([
      ["6020", 4000_00, 0],
      ["6110", 937_60, 0],
      ["3720", 0, 2640_17],
      ["3730", 0, 539_83],
      ["3740", 0, 820_00 + 937_60],
    ]);
  });

  it("Geschäftsführung ohne Beteiligung: Gehalt auf einem eigenen Konto, sonst wie Angestellte", () => {
    const a = { ...abrechnung(ANGESTELLT), geschaeftsfuehrung: true, bestandteile: [{ ...GEHALT, betrag: 4000_00 }] };
    expect(zeilen(buche(a, "SKR03"))[0]).toEqual(["4127", 4000_00, 0]);
    expect(zeilen(buche(a, "SKR04"))[0]).toEqual(["6027", 4000_00, 0]);
    expect(zeilen(buche(a, "SKR04")).slice(1)).toEqual(zeilen(buche(abrechnung(ANGESTELLT), "SKR04")).slice(1));
  });

  it("Entsandte: Freigestellter Lohn bleibt Gehalt (DATEV 2026: 6020 und 4120, § 275 Abs. 2 Nr. 6 Buchst. a HGB)", () => {
    // 5.000 € und Weihnachtsgeld nach einem Abkommen freigestellt
    for (const [kontenrahmen, konto] of [
      ["SKR04", "6020"],
      ["SKR03", "4120"],
    ] as const) {
      for (const freistellung of ["16a", "16b"] as const) {
        const gehalt = { ...GEHALT, betrag: 5000_00, steuerpflichtig: false, freistellung };
        const weihnachtsgeld = { ...gehalt, betrag: 1000_00, laufend: false, lohnart: "weihnachtsgeld" };
        const a = { ...abrechnung({ ...ANGESTELLT, monatsgehalt: 6000_00 }), bestandteile: [gehalt, weihnachtsgeld] };
        expect(zeilen(buche(a, kontenrahmen))[0]).toEqual([konto, 6000_00, 0]);
      }
    }
  });

  it("Versorgungswerk: Der Zuschuss ist sozialer Aufwand, der ganze Beitrag steht als Einbehalt", () => {
    const versicherung = { personengruppe: "101", kv: "voll", rv: "befreit", av: "voll" } as const;
    const r = lohnabrechnung({
      ...{ jahr: 2026, monat: 10, geburtsdatum: "1980-04-12", bundesland: "HB" },
      stammdaten: { ...ANGESTELLT, versicherung, versorgungswerk: { name: "Versorgungswerk", firmenzahler: true } },
    });
    if (!r.ok) throw new Error(r.meldung);
    const a: LohnBuchungsAbrechnung = {
      ...r,
      ...{ art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 },
    };
    const konten: Record<string, number> = Object.fromEntries(buche(a, "SKR04").map((l) => [l.account, l.debit - l.credit]));
    // 9,3 % von 4.000 € vom Betrieb und dasselbe aus dem Netto
    expect(konten).toMatchObject({ "6020": 4000_00, "3725": -744_00, "3720": -r.auszahlung });
    expect(Object.values(konten).reduce((s, n) => s + n, 0)).toBe(0);
  });

  it("SKR03: Minijob mit eigenen Konten, Pauschsteuer an die Minijob-Zentrale (§ 40a Abs. 6 EStG)", () => {
    const a = abrechnung(MINIJOB);
    expect(a.pauschsteuer).toBe(12_06);
    expect(zeilen(buche(a, "SKR03"))).toEqual([
      ["4195", 603_00, 0],
      ["4144", 187_95 - 12_06, 0],
      ["4194", 12_06, 0],
      ["1740", 0, 581_29],
      ["1742", 0, 21_71 + 187_95],
    ]);
  });

  it("SKR04: Minijob", () => {
    expect(zeilen(buche(abrechnung(MINIJOB), "SKR04", "einzelunternehmen"))).toEqual([
      ["6035", 603_00, 0],
      ["6171", 187_95 - 12_06, 0],
      ["6036", 12_06, 0],
      ["3720", 0, 581_29],
      ["3740", 0, 21_71 + 187_95],
    ]);
  });

  describe("pauschale Lohnsteuer auf den Lohn", () => {
    const PAUSCHAL = { satz: 2500, lohnsteuer: 250_00, soli: 13_75, kirchensteuer: 0 };
    const lohn = (weiteres: Partial<Bestandteil>): Bestandteil => ({
      bezeichnung: "Lohn",
      betrag: 1000_00,
      laufend: true,
      steuerpflichtig: false,
      pauschalBesteuert: true,
      svPflichtig: false,
      gesamtbrutto: true,
      pauschal: PAUSCHAL,
      ...weiteres,
    });
    const selbst: Bestandteil = { ...lohn({ betrag: -263_75, gesamtbrutto: false }), pauschal: undefined, lohnart: PAUSCHSTEUER_SELBST, wirkung: "netto" };
    const AUSHILFE: LohnBuchungsAbrechnung = {
      ...abrechnung(MINIJOB),
      kurzfristig: true,
      bestandteile: [lohn({})],
      brutto: 1000_00,
      svArbeitnehmer: 0,
      svArbeitgeber: 3_70,
      pauschsteuer: 0,
      netto: 1000_00,
      auszahlung: 1000_00,
    };

    it("kurzfristig mit 25 %: Aushilfslöhne und Pauschale Steuer für Aushilfen, an das Finanzamt", () => {
      expect(zeilen(buche(AUSHILFE, "SKR03"))).toEqual([
        ["4190", 1000_00, 0],
        ["4130", 3_70, 0],
        ["4199", 263_75, 0],
        ["1740", 0, 1000_00],
        ["1741", 0, 263_75],
        ["1742", 0, 3_70],
      ]);
      expect(buche(AUSHILFE, "SKR04").map((l) => l.account)).toEqual(["6030", "6110", "6040", "3720", "3730", "3740"]);
    });

    it("trägt die Person die Steuer selbst, bleibt kein Aufwand", () => {
      expect(zeilen(buche({ ...AUSHILFE, bestandteile: [lohn({}), selbst], auszahlung: 736_25 }, "SKR03"))).toEqual([
        ["4190", 1000_00, 0],
        ["4130", 3_70, 0],
        ["1740", 0, 736_25],
        ["1741", 0, 263_75],
        ["1742", 0, 3_70],
      ]);
      const m = abrechnung(MINIJOB);
      const zeile = { ...selbst, betrag: -12_06 };
      const lines = buche({ ...m, bestandteile: [lohn({ betrag: 603_00, pauschal: undefined }), zeile], auszahlung: m.netto - 12_06 }, "SKR03");
      expect(lines.some((l) => l.account === "4194")).toBe(false);
    });

    it("mit 20 %: Gehalt und Pauschale Steuer für Arbeitnehmer", () => {
      const a: LohnBuchungsAbrechnung = { ...AUSHILFE, art: "beschaeftigt", kurzfristig: false, bestandteile: [lohn({})] };
      expect(buche(a, "SKR03").map((l) => l.account)).toEqual(["4120", "4130", "4198", "1740", "1741", "1742"]);
    });
  });

  it.each(["SKR03", "SKR04"] as const)("%s: jede Buchung ist ausgeglichen und ohne Steuerschlüssel", (kr) => {
    for (const s of [GGF, MINIJOB, ANGESTELLT]) {
      const lines = buche(abrechnung(s), kr);
      expect(lines.reduce((sum, l) => sum + l.debit - l.credit, 0)).toBe(0);
      expect(lines.every((l) => l.taxCode === null)).toBe(true);
    }
  });

  it("Storno: dieselben Zeilen mit getauschten Seiten", () => {
    const lines = buche(abrechnung(ANGESTELLT), "SKR04");
    const storno = lohnStornoBuchung(lines);
    expect(zeilen(storno)).toEqual(lines.map((l) => [l.account, l.credit, l.debit]));
  });

  it("Einzelunternehmen: keinen Gesellschafter-Geschäftsführer buchen (es gibt keinen)", () => {
    const r = lohnBuchung(abrechnung(GGF), "SKR03", "einzelunternehmen");
    expect(r).toEqual({ ok: false, meldung: expect.stringMatching(/Gesellschafter-Geschäftsführer.*GmbH und UG/) });
  });

  it.each([
    ["SKR03", "4130", "1740"],
    ["SKR04", "6110", "3720"],
  ] as const)("%s: Zuschuss zur privaten Krankenversicherung ist Sozialaufwand und geht mit dem Netto an den Beschäftigten", (rahmen, sozial, verbLohn) => {
    const ohne = abrechnung(ANGESTELLT);
    const r = lohnBuchung({ ...ohne, auszahlung: ohne.netto + 340_00 }, rahmen, "gmbh");
    if (!r.ok) throw new Error(r.meldung);
    expect(r.lines.find((l) => l.account === sozial)?.debit).toBe(ohne.svArbeitgeber + 340_00);
    expect(r.lines.find((l) => l.account === verbLohn)?.credit).toBe(ohne.netto + 340_00);
    expect(r.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("eine Auszahlung unter dem Netto oder ein Zuschuss außerhalb einer Beschäftigung ist nicht buchbar", () => {
    const a = abrechnung(ANGESTELLT);
    expect(lohnBuchung({ ...a, auszahlung: a.netto - 1 }, "SKR03", "gmbh").ok).toBe(false);
    const m = abrechnung(MINIJOB);
    expect(lohnBuchung({ ...m, auszahlung: m.netto + 1 }, "SKR03", "gmbh").ok).toBe(false);
  });

  it("lehnt Abrechnungen ab, deren Summen nicht aufgehen", () => {
    const a = abrechnung(ANGESTELLT);
    expect(lohnBuchung({ ...a, netto: a.netto + 1 }, "SKR03", "gmbh").ok).toBe(false);
    expect(lohnBuchung({ ...a, pauschsteuer: 5_00 }, "SKR03", "gmbh").ok).toBe(false);
    expect(lohnBuchung({ ...a, lohnsteuer: -1 }, "SKR03", "gmbh").ok).toBe(false);
  });
});

describe("Lohnbuchung mit Dienstwagen aus der eigenen Abrechnung (#2293)", () => {
  // 5.500 € Barlohn und 1 % von 50.000 € Listenpreis: 500 € Sachbezug, Lohnsteuer und Kirchensteuer wie für 6.000 €
  // (lohnabrechnung.test.ts). Umsatzsteuer aus dem Bruttowert: 500 € × 19/119 = 79,83 €, Erlös 420,17 €
  // (Abschnitt 15.23 Abs. 11 UStAE: lohnsteuerliche Werte als Bruttowerte, kein Abschlag von 20 %)
  const MIT_WAGEN: LohnStammdaten = {
    ...GGF,
    monatsgehalt: 5500_00,
    dienstwagen: { listenpreis: 50_000_00, antrieb: "verbrenner", entfernungKm: 0, ab: "2024-01-01", bis: null },
  };
  const mitSteuerschluessel = (lines: PostingLine[]) => lines.map((l) => [l.account, l.debit, l.credit, l.taxCode]);

  function sachbezug(kleinunternehmer = false): LohnSachbezug {
    const r = lohnabrechnung({ jahr: 2026, monat: 10, geburtsdatum: "1980-04-12", bundesland: "HB", stammdaten: MIT_WAGEN });
    if (!r.ok) throw new Error(r.meldung);
    return { sachbezugKfz: r.sachbezugKfz, fahrtkostenzuschuss: 0, kleinunternehmer };
  }

  function bucheMitWagen(kontenrahmen: Kontenrahmen, kleinunternehmer = false) {
    const r = lohnBuchung(abrechnung(MIT_WAGEN), kontenrahmen, "gmbh", sachbezug(kleinunternehmer));
    if (!r.ok) throw new Error(r.meldung);
    return r.lines;
  }

  it("SKR03: Barlohn auf 4124, Sachbezug auf 4153, Erlös auf 8611 mit herausgerechneter Umsatzsteuer", () => {
    expect(mitSteuerschluessel(bucheMitWagen("SKR03"))).toEqual([
      ["4124", 5500_00, 0, null],
      ["4153", 500_00, 0, null],
      ["1740", 0, 4094_64, null],
      ["1741", 0, 1289_33 + 116_03, null],
      ["8611", 0, 420_17, "USt19"],
      ["1776", 0, 79_83, "USt19"],
    ]);
  });

  it("SKR04: Barlohn auf 6024, Sachbezug auf 6073, Erlös auf 4947", () => {
    expect(mitSteuerschluessel(bucheMitWagen("SKR04"))).toEqual([
      ["6024", 5500_00, 0, null],
      ["6073", 500_00, 0, null],
      ["3720", 0, 4094_64, null],
      ["3730", 0, 1289_33 + 116_03, null],
      ["4947", 0, 420_17, "USt19"],
      ["3806", 0, 79_83, "USt19"],
    ]);
  });

  it.each([
    ["SKR03", "8614"],
    ["SKR04", "4949"],
  ] as const)("%s als Kleinunternehmer: der ganze Sachbezug ohne Umsatzsteuer auf %s", (kr, konto) => {
    const lines = bucheMitWagen(kr, true);
    expect(mitSteuerschluessel(lines).at(-1)).toEqual([konto, 0, 500_00, null]);
    expect(lines.every((l) => l.taxCode === null)).toBe(true);
  });

  it.each(["SKR03", "SKR04"] as const)("%s: ausgeglichen, mit und ohne Umsatzsteuer", (kr) => {
    for (const kleinunternehmer of [false, true]) {
      expect(bucheMitWagen(kr, kleinunternehmer).reduce((sum, l) => sum + l.debit - l.credit, 0)).toBe(0);
    }
  });

  it("Storno: getauschte Seiten, der Steuerschlüssel bleibt, damit die Umsatzsteuer aus der Voranmeldung wieder herausgeht", () => {
    const lines = bucheMitWagen("SKR03");
    expect(mitSteuerschluessel(lohnStornoBuchung(lines))).toEqual(lines.map((l) => [l.account, l.credit, l.debit, l.taxCode]));
  });

  it("lehnt ab, wenn der Sachbezug fehlt oder nicht vom Netto abgezogen ist, und nennt den Grund", () => {
    const a = abrechnung(MIT_WAGEN);
    const grund = { ok: false, meldung: expect.stringMatching(/Netto abzüglich des Sachbezugs Dienstwagen/) };
    expect(lohnBuchung(a, "SKR03", "gmbh")).toEqual(grund);
    expect(lohnBuchung({ ...a, auszahlung: a.netto }, "SKR03", "gmbh", sachbezug())).toEqual(grund);
  });

  it("lehnt einen Sachbezug über dem Brutto ab", () => {
    const sb = { ...sachbezug(), sachbezugKfz: 6000_01 };
    expect(lohnBuchung(abrechnung(MIT_WAGEN), "SKR03", "gmbh", sb)).toEqual({ ok: false, meldung: expect.stringMatching(/nicht höher/) });
  });
});

describe("Lohnbuchung mit Sachbezug und Fahrtkostenzuschuss für Beschäftigte ohne Gesellschafter-Geschäftsführer (#3052)", () => {
  // Von Hand gerechnet aus der Abrechnung (4.000,00 € Brutto, 2.640,17 € Netto): Im Brutto stecken 357,00 € Sachbezug Dienstwagen
  // und 49,00 € steuerfreier Fahrtkostenzuschuss. Gehalt 4.000,00 − 357,00 − 49,00 = 3.594,00 €, Auszahlung
  // 2.640,17 − 357,00 = 2.283,17 €, Umsatzsteuer aus dem Bruttowert 357,00 × 19/119 = 57,00 €, Erlös 300,00 €.
  // Konten nach dem DATEV-Kontenrahmen 2026: SKR03 4152 / SKR04 6072 „Sachzuwendungen und Dienstleistungen an
  // Arbeitnehmer“ (nicht 4153 / 6073 „an Gesellschafter-Geschäftsführer“), 4175 / 6090 „Fahrtkostenerstattung
  // Wohnung/Arbeitsstätte“
  const a: LohnBuchungsAbrechnung = { ...abrechnung(ANGESTELLT), auszahlung: 2283_17 };
  const sb: LohnSachbezug = { sachbezugKfz: 357_00, fahrtkostenzuschuss: 49_00, kleinunternehmer: false };

  it.each([
    ["SKR03", ["4120", "4152", "4175", "4130", "1740", "1741", "1742", "8611", "1776"]],
    ["SKR04", ["6020", "6072", "6090", "6110", "3720", "3730", "3740", "4947", "3806"]],
  ] as const)("%s: Sachbezug auf dem Konto für Arbeitnehmer, der Zuschuss auf der Fahrtkostenerstattung, beides nicht im Gehalt", (kr, k) => {
    const r = lohnBuchung(a, kr, "gmbh", sb);
    if (!r.ok) throw new Error(r.meldung);
    expect(r.lines.map((l) => [l.account, l.debit, l.credit, l.taxCode])).toEqual([
      [k[0], 3594_00, 0, null],
      [k[1], 357_00, 0, null],
      [k[2], 49_00, 0, null],
      [k[3], 937_60, 0, null],
      [k[4], 0, 2283_17, null],
      [k[5], 0, 539_83, null],
      [k[6], 0, 820_00 + 937_60, null],
      [k[7], 0, 300_00, "USt19"],
      [k[8], 0, 57_00, "USt19"],
    ]);
  });
});

describe("Lohnkonten im Kontenrahmen", () => {
  /** Alle anderen Konten, die Haben bebucht */
  function andereKonten(kr: Kontenrahmen): Set<string> {
    const flat = (value: unknown): string[] => (typeof value === "string" ? [value] : Object.values(value as object).flatMap(flat));
    return new Set([
      ...flat(ACCOUNTS[kr]),
      // loehneDirekt bucht Lohnzahlungen ohne Lohnbuchung und nimmt dafür das Gehaltskonto selbst, reiseMitarbeiter Belege zu
      // denselben Reisekosten, die sonst die Abrechnung als Auslagen ersetzt
      ...EXPENSE_CATEGORY_KEYS.filter((k) => k !== "loehneDirekt" && k !== "reiseMitarbeiter").map((k) => EXPENSE_CATEGORIES[k][kr]),
      ...flat(ASSET_ACCOUNTS[kr]),
      ...Object.values(PAUSCHALE_KONTEN).map((p) => p[kr].konto),
    ]);
  }

  it.each(["SKR03", "SKR04"] as const)("%s: keine Kollision mit anderen Konten von Haben", (kr) => {
    const andere = andereKonten(kr);
    for (const konto of Object.values(LOHN_KONTEN[kr])) expect(andere.has(konto), konto).toBe(false);
    // Sachbezug und Fahrtkostenzuschuss (#3052) auf eigenen Konten, auch nicht auf denen der Lohnbuchung
    for (const konto of Object.values(LOHN_SACHBEZUG_KONTEN[kr])) {
      expect(andere.has(konto), konto).toBe(false);
      expect(Object.values(LOHN_KONTEN[kr]), konto).not.toContain(konto);
    }
  });

  it.each(["SKR03", "SKR04"] as const)("%s: Sachbezug und Zuschuss im Personalaufwand, der Erlös unter den sonstigen Erträgen (#3052)", (kr) => {
    const s = LOHN_SACHBEZUG_KONTEN[kr];
    for (const konto of [s.sachzuwendungen, s.sachzuwendungenGgf, s.fahrtkosten]) {
      expect(postenOf(kr, konto), konto).toBe("personalaufwand");
      expect(carriesForward(kr, konto), konto).toBe(false);
    }
    // DATEV-Kontenrahmen 2026, Spalte GuV: „Sonstige betriebliche Erträge“
    for (const konto of [s.kfz, s.kfzOhneUst]) {
      expect(postenOf(kr, konto), konto).toBe("sonstigeErtraege");
      expect(carriesForward(kr, konto), konto).toBe(false);
    }
  });

  it.each(["SKR03", "SKR04"] as const)("%s: Aufwand im Personalaufwand, Verbindlichkeiten unter den Verbindlichkeiten", (kr) => {
    const k = LOHN_KONTEN[kr];
    for (const konto of [k.gehaelter, k.ggf, k.minijob, k.minijobPauschsteuer, k.sozial, k.minijobSozial]) {
      expect(postenOf(kr, konto), konto).toBe("personalaufwand");
      expect(carriesForward(kr, konto), konto).toBe(false);
    }
    for (const konto of [k.verbLohn, k.verbLohnsteuer, k.verbSv]) {
      expect(postenForSaldo(kr, konto, -100), konto).toBe("passiva.C");
      // Überzahlt (Soll-Saldo): sonstiger Vermögensgegenstand (DATEV „Sonstige Verbindlichkeiten oder Sonstige Vermögensgegenstände“)
      expect(postenForSaldo(kr, konto, 100), konto).toBe("aktiva.B");
      expect(carriesForward(kr, konto), konto).toBe(true);
    }
  });

  it.each(["SKR03", "SKR04"] as const)("%s: E-Bilanz-Positionen der Lohnkonten", (kr) => {
    const k = LOHN_KONTEN[kr];
    const staff = "is.netIncome.regular.operatingTC.staff";
    expect(ebilanzPosition(kr, k.gehaelter, 100)).toBe(`${staff}.salaries.misc`);
    expect(ebilanzPosition(kr, k.ggf, 100)).toBe(`${staff}.salaries.managerPartner`);
    expect(ebilanzPosition(kr, k.minijob, 100)).toBe(`${staff}.salaries.minijobs`);
    expect(ebilanzPosition(kr, k.minijobPauschsteuer, 100)).toBe(`${staff}.salaries.minijobs`);
    expect(ebilanzPosition(kr, k.sozial, 100)).toBe(`${staff}.social.socExp.other`);
    expect(ebilanzPosition(kr, k.minijobSozial, 100)).toBe(`${staff}.social.socExp.other`);
    expect(ebilanzPosition(kr, k.verbLohn, -100)).toBe("bs.eqLiab.liab.other.employees");
    expect(ebilanzPosition(kr, k.verbLohn, 100)).toBe("bs.ass.currAss.receiv.other.employees");
    expect(ebilanzPosition(kr, k.verbLohnsteuer, -100)).toBe("bs.eqLiab.liab.other.theroffTax.otherTaxes");
    expect(ebilanzPosition(kr, k.verbLohnsteuer, 100)).toBe("bs.ass.currAss.receiv.other.otherTaxRec");
    expect(ebilanzPosition(kr, k.verbSv, -100)).toBe("bs.eqLiab.liab.other.thereoffSocSec");
    expect(ebilanzPosition(kr, k.verbSv, 100)).toBe("bs.ass.currAss.receiv.other.socInsur");
  });

  it.each(["SKR03", "SKR04"] as const)("%s: EÜR-Zeilen für Sachbezug und Fahrtkostenzuschuss (#3052)", (kr) => {
    const s = LOHN_SACHBEZUG_KONTEN[kr];
    for (const konto of [s.sachzuwendungen, s.sachzuwendungenGgf, s.fahrtkosten]) expect(euerZuordnung(kr, konto), konto).toBe("personal");
    expect(euerZuordnung(kr, s.kfz)).toBe("einnahmenSteuerpflichtig");
    expect(euerZuordnung(kr, s.kfzOhneUst)).toBe("einnahmenSteuerfrei");
    expect(euerZuordnung(kr, s.kfzOhneUst, "sonst", true)).toBe("einnahmenKleinunternehmer");
  });

  it.each(["SKR03", "SKR04"] as const)("%s: E-Bilanz-Positionen für Sachbezug und Fahrtkostenzuschuss (#3052)", (kr) => {
    const s = LOHN_SACHBEZUG_KONTEN[kr];
    const staff = "is.netIncome.regular.operatingTC.staff";
    // Mussfelder der Taxonomie 6.9 und 6.10: Sachbezüge im Personalaufwand, Sachbezug Kfz-Gestellung bei den sonstigen Erträgen
    expect(ebilanzPosition(kr, s.sachzuwendungen, 100)).toBe(`${staff}.salaries.inKind`);
    expect(ebilanzPosition(kr, s.sachzuwendungenGgf, 100)).toBe(`${staff}.salaries.inKind`);
    expect(ebilanzPosition(kr, s.fahrtkosten, 100)).toBe(`${staff}.salaries.misc`);
    const kfz = "is.netIncome.regular.operatingTC.otherOpRevenue.ownConsumption.nonCashBenefitsCompCar";
    expect(ebilanzPosition(kr, s.kfz, -100)).toBe(kfz);
    // Dasselbe Konto wie für andere Sachbezüge ohne Umsatzsteuer aus der Lohnbuchung
    expect(ebilanzPosition(kr, s.kfzOhneUst, -100)).toBe("is.netIncome.regular.operatingTC.otherOpRevenue.ownConsumption.nonCashBenefitsOther");
  });
});

describe("Bezüge und Abzüge", () => {
  const posten = (key: LohnartKey, betrag: number, menge: number | null = null, satz: number | null = null) => {
    const p = lohnposten(key, LOHNARTEN[key], { betrag, menge, satz }, null);
    if (!p.ok) throw new Error(p.meldung);
    return p.posten;
  };
  const jahresstand = { svTage: 270, arbeitslohn: 0, freibetrag: 0, hinzurechnung: 0, beitragspflichtig: { kv: 0, pv: 0, rvAv: 0 }, einmalig: 0 };
  function buche(extra: Partial<Parameters<typeof lohnabrechnung>[0]>, stammdaten = ANGESTELLT) {
    const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", stammdaten, jahresstand, ...extra });
    if (!r.ok) throw new Error(r.meldung);
    const b = lohnBuchung({ ...r, art: stammdaten.art, svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 }, "SKR04", "gmbh");
    if (!b.ok) throw new Error(b.meldung);
    const [s, h] = [b.lines.reduce((x, l) => x + l.debit, 0), b.lines.reduce((x, l) => x + l.credit, 0)];
    expect(s).toBe(h);
    return { r, konto: new Map(b.lines.map((l) => [l.account, l.debit - l.credit])) };
  }

  it("bucht Geld auf den Aufwand, Sachbezüge nicht noch einmal, Pauschalsteuer an das Finanzamt", () => {
    const { r, konto } = buche({ posten: [posten("tantieme", 1000_00), posten("sachgeschenk", 100_00), posten("erholungsbeihilfe", 100_00)] });
    expect([konto.get("6020"), konto.get("6029"), konto.get("6060"), konto.get("6039")]).toEqual([4000_00, 1000_00, 100_00, 31_65 + 26_37]);
    expect(konto.get("3730")).toBe(-(r.lohnsteuer + r.soli + r.kirchensteuer + 58_02));
    expect(konto.get("3720")).toBe(-r.auszahlung);
  });

  it("führt Vorschüsse als Forderung, Abzüge als Einbehalt und einen Abschlag als gezahlten Lohn", () => {
    const { r, konto } = buche({ posten: [posten("vorschuss", 500_00), posten("nettoabzug", 30_00), posten("abschlag", 200_00), posten("auslagen", 45_00)] });
    expect([konto.get("1340"), konto.get("3725"), konto.get("6650")]).toEqual([500_00, -30_00, 45_00]);
    expect(konto.get("3720")).toBe(-(r.auszahlung + 200_00));
    expect(buche({ vorschussOffen: 500_00 }).konto.get("1340")).toBe(-500_00);
  });

  it("bucht eine Korrektur gegen die Verbindlichkeit, auf der sie seit dem korrigierten Monat steht", () => {
    for (const offen of [120_00, -80_00]) {
      const { r, konto } = buche({ korrekturen: [{ id: "k", bezeichnung: "Korrektur aus März 2026", offen }] });
      expect(r.auszahlung).toBe(r.netto + offen);
      expect(konto.get("3720")).toBe(-r.netto);
    }
  });

  it("bucht Zuschüsse zu Fahrten auf ihre eigenen Konten, die Pauschalsteuer von 15 % an das Finanzamt", () => {
    const { konto } = buche({
      posten: [posten("jobticket", 63_00), posten("fahrtkosten", 100_00), posten("kilometergeld", 30_00), posten("verpflegung", 28_00)],
    });
    expect([konto.get("6090"), konto.get("6668"), konto.get("6650")]).toEqual([163_00, 30_00, 28_00]);
    // 15,00 € Lohnsteuer, 0,82 € Soli; ohne Religion keine Kirchensteuer
    expect(konto.get("6039")).toBe(15_82);
  });

  it("bucht Stundenlohn als Löhne", () => {
    const { konto } = buche({ posten: [posten("stunden", 0, 160_00, 20_00)] }, { ...ANGESTELLT, stundenlohn: 20_00 });
    expect([konto.get("6010"), konto.get("6020")]).toEqual([3200_00, undefined]);
  });
});

describe("Nebenbuch Lohn (manuelle Buchungen)", () => {
  it.each(["SKR03", "SKR04"] as const)("%s: alle Lohnkonten führt das Nebenbuch Lohn", (kr) => {
    const managed = ledgerManagedAccounts(kr);
    const frei = new Set([
      "freiwilligPflichtig",
      "freiwilligFrei",
      "pauschsteuer",
      "aushilfen",
      "aushilfenPauschsteuer",
      "auslagen",
      "vorschuss",
      "kurzarbeit",
      "krankengeldKug",
      "einbehalt",
    ]);
    for (const konto of Object.entries(LOHN_KONTEN[kr]).flatMap(([key, k]) => (frei.has(key) ? [] : [k]))) expect(managed.get(konto), konto).toBe("Lohn");
  });

  it.each(["SKR03", "SKR04"] as const)("%s: Konten für Sachbezug und Zuschuss bleiben frei bebuchbar (#3052)", (kr) => {
    const managed = ledgerManagedAccounts(kr);
    for (const konto of Object.values(LOHN_SACHBEZUG_KONTEN[kr])) expect(managed.get(konto), konto).toBeUndefined();
    // Etwa ein Gutschein an eine Beschäftigte gegen „Sonstige Verbindlichkeiten“ (SKR03 1700, SKR04 3500)
    const gutschein = manualPostingIssues(
      [
        { account: LOHN_SACHBEZUG_KONTEN[kr].sachzuwendungen, debit: 50_00, credit: 0 },
        { account: kr === "SKR03" ? "1700" : "3500", debit: 0, credit: 50_00 },
      ],
      kr,
      "gmbh",
    );
    expect(gutschein).toEqual([]);
  });

  it("SKR03: manuelle Umbuchung auf 4120 abgelehnt", () => {
    const issues = manualPostingIssues(
      [
        { account: "4120", debit: 100_00, credit: 0 },
        { account: "0730", debit: 0, credit: 100_00 },
      ],
      "SKR03",
      "gmbh",
    );
    expect(issues).toContain("Zeile 1: Konto 4120 führt das Nebenbuch Lohn");
  });

  it("SKR04: in der Eröffnung sind die Lohnverbindlichkeiten aus der bisherigen Buchhaltung erlaubt, der Aufwand nicht", () => {
    const eroeffnung = (account: string) =>
      manualPostingIssues(
        [
          { account: "9000", debit: 500_00, credit: 0 },
          { account, debit: 0, credit: 500_00 },
        ],
        "SKR04",
        "gmbh",
        "eroeffnung",
      );
    for (const konto of ["3720", "3730", "3740"]) expect(eroeffnung(konto)).toEqual([]);
    expect(eroeffnung("6020")).toEqual(["Zeile 2: Konto 6020 ist ein Erfolgskonto; die Eröffnung übernimmt nur Bestände"]);
    // Umbuchung im laufenden Jahr bleibt gesperrt
    expect(
      manualPostingIssues(
        [
          { account: "3730", debit: 500_00, credit: 0 },
          { account: "3510", debit: 0, credit: 500_00 },
        ],
        "SKR04",
        "gmbh",
      ),
    ).toEqual(["Zeile 1: Konto 3730 führt das Nebenbuch Lohn"]);
  });
});
