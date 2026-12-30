import { describe, expect, it } from "vitest";
import { type Kassensatz, kassensatzAm, u1Pruefung, u1Satz } from "./index.ts";

const satz = (gueltigAb: string, zusatzbeitrag: number): Kassensatz => ({
  gueltigAb,
  zusatzbeitrag,
  u1Tarife: [
    { erstattung: 5000, satz: 160 },
    { erstattung: 8000, satz: 380 },
  ],
  u1Erstattung: 8000,
  u2: 44,
});

describe("Sätze einer Krankenkasse", () => {
  it("nimmt die am Tag geltenden, vor den ersten die ersten", () => {
    const saetze = [satz("2027-01-01", 269), satz("2026-01-01", 245)];
    expect(kassensatzAm(saetze, "2026-12-31")?.zusatzbeitrag).toBe(245);
    expect(kassensatzAm(saetze, "2027-01-01")?.zusatzbeitrag).toBe(269);
    expect(kassensatzAm(saetze, "2025-06-01")?.zusatzbeitrag).toBe(245);
    expect(kassensatzAm([], "2027-01-01")).toBeUndefined();
  });

  it("kennt den Umlagesatz des gewählten Tarifs", () => {
    expect(u1Satz(satz("2027-01-01", 269))).toBe(380);
    expect(u1Satz({ ...satz("2027-01-01", 269), u1Erstattung: null })).toBeNull();
  });
});

describe("Teilnahme am U1-Verfahren (§ 1 und § 3 AAG)", () => {
  const personen = (n: number, wochenstunden: number, eintritt = "2020-01-01", austritt: string | null = null) =>
    Array.from({ length: n }, () => ({ eintritt, austritt, wochenstunden }));

  it("zählt Teilzeit bis 10, 20 und 30 Stunden als 0,25, 0,5 und 0,75", () => {
    const { jeMonat, empfehlung } = u1Pruefung(2027, [...personen(28, 4000), ...personen(2, 1000), ...personen(1, 2000), ...personen(1, 3000)]);
    expect(jeMonat[0]).toBe(2975);
    expect(empfehlung).toBe(true);
    expect(u1Pruefung(2027, [...personen(30, 4000), ...personen(1, 1000)]).empfehlung).toBe(false);
  });

  it("verlangt acht Monate mit höchstens 30, bei einem jungen Betrieb die Mehrheit seiner Monate", () => {
    const wechsel = (bis: string) => [...personen(30, 4000), ...personen(1, 4000, "2020-01-01", bis)];
    expect(u1Pruefung(2027, wechsel("2026-04-30"))).toMatchObject({ kleineMonate: 8, empfehlung: true });
    expect(u1Pruefung(2027, wechsel("2026-05-31"))).toMatchObject({ kleineMonate: 7, empfehlung: false });
    expect(u1Pruefung(2027, [...personen(31, 4000, "2026-09-01")]).empfehlung).toBe(false);
    expect(u1Pruefung(2027, [...personen(30, 4000, "2026-09-01"), ...personen(1, 4000, "2026-12-01")]).empfehlung).toBe(true);
    // Überwiegend heißt mehr als die Hälfte: zwei von vier Monaten reichen nicht
    expect(u1Pruefung(2027, [...personen(30, 4000, "2026-09-01"), ...personen(1, 4000, "2026-11-01")]).empfehlung).toBe(false);
    expect(u1Pruefung(2027, []).empfehlung).toBe(true);
  });
});
