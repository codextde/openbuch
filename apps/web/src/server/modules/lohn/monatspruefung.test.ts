import { describe, expect, it } from "vitest";
import type { Employee } from "./lohndaten.ts";
import { grenzenPunkte } from "./jahreswechsel.ts";
import { mindestlohnPunkt, pkvPunkt, sprungPunkt } from "./monatspruefung.ts";

const person = (werte: Partial<Employee>) =>
  ({
    art: "beschaeftigt",
    monatsgehalt: 3000_00,
    sonderzahlungen: 0,
    krankenversicherung: "gesetzlich",
    kvFreiwillig: false,
    gruppe: "",
    geburtsdatum: "1990-05-01",
    arbeitszeit: [],
    ...werte,
  }) as Employee;

describe("Prüfung eines Monats", () => {
  it("vergleicht den Lohn mit dem Mindestlohn für die Arbeitszeit, nicht beim Geschäftsführer", () => {
    const halb = [400, 400, 400, 400, 400, 0, 0];
    // 20 Stunden: 14,60 × 20 × 52 / 12 = 1.265,34 €
    expect(mindestlohnPunkt(person({ arbeitszeit: halb }), 1265_34, 2027)).toBeNull();
    expect(mindestlohnPunkt(person({ arbeitszeit: halb }), 1265_33, 2027)).toMatch(/1\.265,34/);
    expect(mindestlohnPunkt(person({ art: "ggf", arbeitszeit: halb }), 100, 2027)).toBeNull();
    expect(mindestlohnPunkt(person({ art: "minijob", arbeitszeit: [] }), 100, 2027)).toBeNull();
  });

  it("kennt die Ausnahmen vom Mindestlohn (§ 22 MiLoG)", () => {
    const stelle = { arbeitszeit: [800, 800, 800, 800, 800, 0, 0], geburtsdatum: "2010-05-01" };
    for (const gruppe of ["azubi", "dual", "praktikum", "zwischenpraktikum", "geschaeftsfuehrung", "schueler"] as const)
      expect(mindestlohnPunkt(person({ ...stelle, gruppe }), 1000_00, 2027)).toBeNull();
    expect(mindestlohnPunkt(person({ ...stelle, gruppe: "schueler", geburtsdatum: "2008-05-01" }), 1000_00, 2027)).toMatch(/Mindestlohn/);
    expect(mindestlohnPunkt(person({ ...stelle, gruppe: "werkstudent" }), 1000_00, 2027)).toMatch(/Mindestlohn/);
  });

  it("meldet ab fünf Prozent Unterschied zuerst das Brutto, sonst das Netto", () => {
    const vor = { brutto: 3000_00, netto: 2000_00 };
    expect(sprungPunkt({ brutto: 3150_00, netto: 2080_00 }, vor, "Januar 2027")).toMatch(/^Brutto/);
    expect(sprungPunkt({ brutto: 3000_00, netto: 1890_00 }, vor, "Januar 2027")).toMatch(/^Netto/);
    expect(sprungPunkt({ brutto: 3149_00, netto: 2099_00 }, vor, "Januar 2027")).toBeNull();
    expect(sprungPunkt({ brutto: 1, netto: 1 }, null, "Januar 2027")).toBeNull();
  });
});

describe("Private Versicherung", () => {
  it("nennt Beiträge, die mit 0 € in den Stammdaten stehen; ohne sie ist der Zuschuss 0 €", () => {
    const privat = person({ krankenversicherung: "privat", pkvBeitragKv: 0, pkvBeitragPv: 60_00, pkvBasisbeitrag: 400_00 });
    expect(pkvPunkt(privat)).toMatch(/^Private Versicherung mit 0,00 €: Beitrag zur Krankenversicherung\./);
    expect(pkvPunkt({ ...privat, pkvBeitragKv: 500_00 })).toBeNull();
    expect(pkvPunkt(person({}))).toBeNull();
  });
});

describe("Grenzen zum Jahreswechsel (§ 6 Abs. 4, § 8 SGB V)", () => {
  const nach = (dezember: Partial<Employee> | null, januar: Partial<Employee>) => grenzenPunkte(dezember && person(dezember), person(januar), 2027);

  it("versicherungsfrei erst über der Grenze beider Jahre: 6.450 € und 7.012,50 €", () => {
    expect(nach({ monatsgehalt: 7100_00 }, { monatsgehalt: 7100_00 })[0]).toMatch(/nicht mehr krankenversicherungspflichtig/);
    expect(nach({ monatsgehalt: 7000_00 }, { monatsgehalt: 7000_00 })).toEqual([]);
    expect(nach({ monatsgehalt: 6000_00 }, { monatsgehalt: 7100_00 })).toEqual([]);
    expect(nach(null, { monatsgehalt: 7100_00 })).toEqual([]);
    // Sonderzahlungen zählen mit
    expect(nach({ monatsgehalt: 6500_00, sonderzahlungen: 6500_00 }, { monatsgehalt: 6500_00, sonderzahlungen: 6500_00 })).toHaveLength(1);
  });

  it("wieder pflichtig, wer freiwillig oder privat versichert unter die neue Grenze fällt", () => {
    expect(nach({ monatsgehalt: 6800_00 }, { monatsgehalt: 6800_00, kvFreiwillig: true })[0]).toMatch(/ab Januar krankenversicherungspflichtig/);
    expect(nach({ monatsgehalt: 6800_00 }, { monatsgehalt: 6800_00, krankenversicherung: "privat" })).toHaveLength(1);
    expect(nach({ monatsgehalt: 7100_00 }, { monatsgehalt: 7100_00, kvFreiwillig: true })).toEqual([]);
  });

  it("wer Ende 2026 privat versichert war, bleibt bis 6.712,50 € frei (§ 6 Abs. 8 SGB V)", () => {
    const privat = (monatsgehalt: number) => ({ monatsgehalt, krankenversicherung: "privat" as const });
    expect(nach(privat(6712_51), privat(6712_51))).toEqual([]);
    expect(nach(privat(7012_50), privat(7012_50))).toEqual([]);
    expect(nach(privat(6712_50), privat(6712_50))[0]).toMatch(/80\.550,00.*§ 6 Abs\. 8 SGB V/);
    // Freiwillig gesetzlich Versicherte haben sie nicht
    expect(nach({ monatsgehalt: 6800_00, kvFreiwillig: true }, { monatsgehalt: 6800_00, kvFreiwillig: true })[0]).toMatch(/84\.150,00/);
  });

  it("Minijob bis zur neuen Grenze, Geschäftsführer nie", () => {
    expect(nach({}, { monatsgehalt: 633_00 })[0]).toMatch(/Minijob/);
    expect(nach({}, { monatsgehalt: 633_01 })).toEqual([]);
    expect(nach({}, { monatsgehalt: 500_00, art: "ggf" })).toEqual([]);
  });

  it("Ausbildung und vorgeschriebenes Praktikum werden nie ein Minijob, ein Werkstudent schon", () => {
    for (const gruppe of ["azubi", "dual", "praktikum", "zwischenpraktikum"] as const) expect(nach({ gruppe }, { monatsgehalt: 620_00, gruppe })).toEqual([]);
    const gruppe = "werkstudent" as const;
    expect(nach({ gruppe }, { monatsgehalt: 620_00, gruppe })[0]).toMatch(/Minijob/);
    expect(nach({ gruppe, monatsgehalt: 7100_00 }, { gruppe, monatsgehalt: 7100_00 })).toEqual([]);
  });
});
