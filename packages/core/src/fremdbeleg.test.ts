import { describe, expect, it } from "vitest";
import { foreignToEuro } from "./currency.ts";
import { kursAusBetraegen, umsaetzeZumFremdbeleg } from "./fremdbeleg.ts";

const beleg = { original: 10_000, kurs: "1.08", datum: "2026-03-10" };
// 100,00 USD zu 1,08 sind 92,59 €
const umsatz = (amount: number, bookingDate = "2026-03-12") => ({ amount, bookingDate });

describe("Abbuchung zu einem Beleg in Fremdwährung", () => {
  it("passt bis drei Prozent und zehn Tage neben Kurs und Belegdatum", () => {
    const passt = (u: ReturnType<typeof umsatz>) => umsaetzeZumFremdbeleg(beleg, [u]).length === 1;
    expect(passt(umsatz(-9_259))).toBe(true);
    // 3 % von 92,59 € sind 2,7777 €
    expect(passt(umsatz(-9_536))).toBe(true);
    expect(passt(umsatz(-9_537))).toBe(false);
    expect(passt(umsatz(-8_982))).toBe(true);
    expect(passt(umsatz(-8_981))).toBe(false);
    expect(passt(umsatz(9_259))).toBe(false);
    expect(passt(umsatz(-9_259, "2026-03-20"))).toBe(true);
    expect(passt(umsatz(-9_259, "2026-03-21"))).toBe(false);
    expect(passt(umsatz(-9_259, "2026-02-28"))).toBe(true);
  });

  it("nennt den besten zuerst und den Kurs der Bank", () => {
    const treffer = umsaetzeZumFremdbeleg(beleg, [umsatz(-9_400), umsatz(-9_300)]);
    expect(treffer.map((t) => t.umsatz.amount)).toEqual([-9_300, -9_400]);
    expect(treffer[0]).toMatchObject({ bankkurs: "1.075269", tage: 2 });
  });

  it("der Kurs aus den Beträgen führt auf den Cent zum Betrag der Bank zurück", () => {
    for (const [original, euro] of [
      [10_000, 9_300],
      [4_999, 4_621],
      [1_234_567, 1_140_001],
      [500_000, 3_071],
    ] as const) {
      expect(foreignToEuro(original, kursAusBetraegen(original, euro)!)).toBe(euro);
    }
    expect(kursAusBetraegen(100, 0)).toBeNull();
  });
});
