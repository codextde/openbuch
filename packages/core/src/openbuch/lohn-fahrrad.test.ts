import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnStammdaten, steuerfreieBezuege } from "../lohnabrechnung/index.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { fahrradFehler, fahrradPosten, fahrradWert, type LohnFahrrad, mitFahrraedern } from "./lohn-fahrrad.ts";

const JUNI = { erster: "2026-06-01", letzter: "2026-06-30" };
const RAD: LohnFahrrad = {
  bezeichnung: "Pedelec",
  preis: 3_999_00,
  ab: "2026-06-15",
  bis: null,
  zusaetzlich: false,
  umwandlung: 100_00,
  nutzungsentgelt: 0,
};

describe("Wert der Nutzung (Ländererlasse v. 9.1.2020, Rn. 1 und 2)", () => {
  it.each([
    // Ein Viertel von 3.999 € sind 999,75 €, abgerundet 900 €
    [3_999_00, "2026-06-15", 9_00],
    [4_000_00, "2026-06-15", 10_00],
    [4_000_00, "2018-12-31", 40_00],
    [4_000_00, "2031-01-01", 40_00],
    [399_00, "2026-01-01", 0],
  ])("%i Cent, überlassen ab %s: %i Cent im Monat", (preis, ab, wert) => {
    expect(fahrradWert({ preis, ab })).toBe(wert);
  });
});

describe("Posten", () => {
  it("senkt den Barlohn um die Umwandlung und setzt den Vorteil an, angefangene Monate voll", () => {
    expect(fahrradPosten([RAD], JUNI).map((p) => [p.lohnart, p.betrag, p.wirkung])).toEqual([
      ["fahrrad", 9_00, "sachbezug"],
      ["fahrrad_umwandlung", -100_00, "geld"],
    ]);
    expect(fahrradPosten([{ ...RAD, bis: "2026-06-20" }], JUNI)).toHaveLength(2);
    expect(fahrradPosten([{ ...RAD, ab: "2026-07-01" }], JUNI)).toEqual([]);
    expect(mitFahrraedern(undefined, [RAD], JUNI)).toEqual({ monatlich: -91_00, imJahr: 0, steuerMonatlich: -91_00 });
  });

  it("lässt ein zusätzlich überlassenes Rad steuerfrei (§ 3 Nr. 37 EStG)", () => {
    const frei = { ...RAD, zusaetzlich: true, umwandlung: 0 };
    expect(fahrradPosten([frei], JUNI)).toMatchObject([{ steuer: "frei", sv: "frei", wirkung: "info" }]);
    expect(mitFahrraedern(undefined, [frei], JUNI)).toBeUndefined();
    expect(fahrradFehler({ ...frei, umwandlung: 50_00 })).toContain("§ 8 Abs. 4 EStG");
  });

  // UStAE 15.24 Abs. 3 Satz 3 bis 6
  it("rechnet die Umsatzsteuer aus 1 % der ganzen Preisempfehlung, unter 500 € keine", () => {
    expect(fahrradPosten([RAD], JUNI)[0]!.umsatz).toEqual({ basis: 32_77, steuer: 6_23 });
    expect(fahrradPosten([{ ...RAD, preis: 499_00 }], JUNI)[0]!.umsatz).toEqual({ basis: 0, steuer: 0 });
  });
});

describe("in der Abrechnung", () => {
  const PERSON: LohnStammdaten = {
    art: "beschaeftigt",
    monatsgehalt: 3_000_00,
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
  const abrechnung = (raeder: LohnFahrrad[], weiteres: Partial<LohnStammdaten> = {}) => {
    const r = lohnabrechnung({ jahr: 2026, monat: 6, bundesland: "BY", stammdaten: { ...PERSON, ...weiteres, fahrraeder: raeder } });
    if (!r.ok) throw new Error(r.meldung);
    return r;
  };
  const buchung = (r: ReturnType<typeof abrechnung>) => {
    const b = lohnBuchung(
      { ...r, art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 },
      "SKR04",
      "einzelunternehmen",
      { sachbezugKfz: r.sachbezugKfz, fahrtkostenzuschuss: 0, kleinunternehmer: false },
    );
    if (!b.ok) throw new Error(b.meldung);
    return b.lines;
  };

  it("rechnet Umwandlung, Vorteil und Eigenanteil und bucht den Umsatz", () => {
    const r = abrechnung([{ ...RAD, nutzungsentgelt: 5_00 }]);
    expect(r).toMatchObject({ brutto: 2_904_00, steuerBrutto: 2_904_00, svBrutto: 2_904_00, sachbezugKfz: 0 });
    expect(r.auszahlung).toBe(r.netto - 4_00 - 5_00);
    const lines = buchung(r);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(lines.find((l) => l.account === "6072")).toMatchObject({ debit: 34_00 });
    expect(lines.find((l) => l.account === "6020")).toMatchObject({ debit: 2_900_00 });
  });

  it("ändert beim steuerfreien Rad weder Brutto noch Auszahlung; es steht nicht im Lohnkonto (§ 4 Abs. 2 Nr. 4 LStDV)", () => {
    const ohne = abrechnung([]);
    const mit = abrechnung([{ ...RAD, zusaetzlich: true, umwandlung: 0 }]);
    expect(mit).toMatchObject({ brutto: ohne.brutto, netto: ohne.netto, auszahlung: ohne.auszahlung });
    expect(steuerfreieBezuege(mit.bestandteile)).toBe(0);
    expect(buchung(mit).reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("geht neben einem Dienstwagen, dessen Umsatz sein Sachbezug ist", () => {
    const r = abrechnung([RAD], { dienstwagen: { listenpreis: 42_000_00, antrieb: "verbrenner", entfernungKm: 15, ab: "2026-01-01", bis: null } });
    expect(r.sachbezugKfz).toBe(609_00);
    const lines = buchung(r);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(lines.find((l) => l.account === "4947")).toMatchObject({ credit: 511_76 + 32_77 });
  });
});
