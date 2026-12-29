import { describe, expect, it } from "vitest";
import { type PflegePerson, pflegemerkmale, vollendetAm } from "./pflegemerkmale.ts";

const PERSON: PflegePerson = { geburtsdatum: "1990-05-10", eintritt: "2024-01-01", elternteil: false, kinder: [] };
const kind = (geburtsdatum: string, nachweisAm: string | null = "2024-01-01", digital = false) => ({ geburtsdatum, nachweisAm, digital });

describe("vollendetAm", () => {
  it("ist der Tag vor dem Geburtstag (§ 187 Abs. 2, § 188 Abs. 2 BGB)", () => {
    expect(vollendetAm("2003-02-01", 23)).toBe("2026-01-31");
    expect(vollendetAm("2004-02-29", 23)).toBe("2027-02-28");
  });
});

describe("Zuschlag für Kinderlose", () => {
  it("beginnt im Monat nach dem 23. Geburtstag; am Monatsersten Geborene vollenden es schon im Vormonat", () => {
    const jung = { ...PERSON, geburtsdatum: "2003-05-10" };
    expect(pflegemerkmale(jung, 2026, 5).kinderlosenzuschlag).toBe(false);
    expect(pflegemerkmale(jung, 2026, 6).kinderlosenzuschlag).toBe(true);
    expect(pflegemerkmale({ ...PERSON, geburtsdatum: "2003-05-01" }, 2026, 5).kinderlosenzuschlag).toBe(true);
  });

  it("entfällt für Eltern auf Dauer und für vor 1940 Geborene", () => {
    expect(pflegemerkmale({ ...PERSON, elternteil: true }, 2026, 5)).toEqual({ kinderlosenzuschlag: false, kinderUnter25: 0 });
    expect(pflegemerkmale({ ...PERSON, kinder: [kind("1995-01-01")] }, 2026, 5)).toEqual({ kinderlosenzuschlag: false, kinderUnter25: 0 });
    expect(pflegemerkmale({ ...PERSON, geburtsdatum: "1939-12-31" }, 2026, 5).kinderlosenzuschlag).toBe(false);
  });

  it("bleibt ohne Nachweis des Kindes (§ 55 Abs. 3a Satz 1 SGB XI)", () => {
    expect(pflegemerkmale({ ...PERSON, kinder: [kind("2020-01-01", null)] }, 2026, 5)).toEqual({ kinderlosenzuschlag: true, kinderUnter25: 0 });
  });
});

describe("Kinder unter 25", () => {
  it("zählen bis zum Ende des Monats, in dem sie 25 werden", () => {
    const eltern = { ...PERSON, kinder: [kind("2001-05-10"), kind("2010-01-01")] };
    expect(pflegemerkmale(eltern, 2026, 5).kinderUnter25).toBe(2);
    expect(pflegemerkmale(eltern, 2026, 6).kinderUnter25).toBe(1);
  });

  it("zählen ab dem Geburtsmonat, wenn der Nachweis binnen sechs Monaten kommt, sonst ab dem Folgemonat des Nachweises", () => {
    const rechtzeitig = { ...PERSON, kinder: [kind("2026-02-15", "2026-08-15")] };
    expect(pflegemerkmale(rechtzeitig, 2026, 2).kinderUnter25).toBe(1);
    const spaet = { ...PERSON, kinder: [kind("2026-02-15", "2026-08-16")] };
    expect(pflegemerkmale(spaet, 2026, 8).kinderUnter25).toBe(0);
    expect(pflegemerkmale(spaet, 2026, 9).kinderUnter25).toBe(1);
    expect(pflegemerkmale({ ...PERSON, kinder: [kind("2026-02-15", "2026-08-16", true)] }, 2026, 2).kinderUnter25).toBe(1);
  });

  it("mit dem Eintritt beginnt die Frist neu", () => {
    const neu = { ...PERSON, eintritt: "2027-01-01", kinder: [kind("2025-09-01", "2027-03-01")] };
    expect(pflegemerkmale(neu, 2027, 1).kinderUnter25).toBe(1);
  });
});
