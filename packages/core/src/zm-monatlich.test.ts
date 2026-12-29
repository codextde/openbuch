import { describe, expect, it } from "vitest";
import {
  geltendeZmWechsel,
  parseZmKey,
  vierQuartaleDavor,
  zmFristVon,
  zmGrenzmonat,
  zmMeldet,
  zmMonatlichAb,
  zmNachbar,
  zmZeitraumDesMonats,
  type ZmWechsel,
} from "./index.ts";

const ab = (year: number, month: number, monatlich = true): ZmWechsel => ({ year, month, monatlich });
const m = (year: number, month: number) => ({ year, month });

describe("monatliche Zusammenfassende Meldung (§ 18a Abs. 1 bis 3 UStG)", () => {
  it("gilt im ganzen Quartal, in dem sie beginnt, und danach bis zum Wechsel zurück", () => {
    const wechsel = [ab(2026, 5), ab(2027, 7, false)];
    expect(zmMonatlichAb(wechsel, m(2026, 41))).toBeNull();
    expect(zmMonatlichAb(wechsel, m(2026, 4))).toEqual(m(2026, 5));
    expect(zmMonatlichAb(wechsel, m(2026, 43))).toEqual(m(2026, 7));
    expect(zmMonatlichAb(wechsel, m(2027, 6))).toEqual(m(2027, 4));
    expect(zmMonatlichAb(wechsel, m(2027, 8))).toBeNull();
    expect([3, 4, 6].map((month) => zmZeitraumDesMonats([], m(2026, month), wechsel))).toEqual([m(2026, 41), m(2026, 4), m(2026, 6)]);
    expect(zmNachbar([], m(2026, 41), 1, wechsel)).toEqual(m(2026, 4));
    expect(zmNachbar([], m(2026, 4), -1, wechsel)).toEqual(m(2026, 41));
    expect(zmNachbar([], m(2027, 6), 1, wechsel)).toEqual(m(2027, 43));
  });

  it("ein neuer Eintrag ersetzt, was ab seinem Monat galt", () => {
    expect(geltendeZmWechsel([ab(2026, 5), ab(2027, 1, false), ab(2026, 10)])).toEqual([ab(2026, 5), ab(2026, 10)]);
    expect(geltendeZmWechsel([ab(2026, 5), ab(2026, 4, false)])).toEqual([ab(2026, 4, false)]);
  });

  it("Frist ist der 25. des Folgemonats; für die Monate vor dem Überschreiten die Frist dieses Monats, am Wochenende der nächste Werktag", () => {
    const wechsel = [ab(2026, 5)];
    // 25.06.2026 ist ein Donnerstag, der 25.07. ein Samstag
    expect([4, 5, 6].map((month) => zmFristVon(m(2026, month), wechsel))).toEqual(["2026-06-25", "2026-06-25", "2026-07-27"]);
    expect(zmFristVon(m(2026, 12), wechsel)).toBe("2027-01-25");
    expect(zmFristVon(m(2026, 42))).toBe("2026-07-27");
  });

  it("sonstige Leistungen stehen im letzten Monat des Quartals", () => {
    expect([1, 2, 3, 12, 41, 45].map((month) => zmMeldet(m(2026, month), "S"))).toEqual([false, false, true, true, true, true]);
    expect(zmMeldet(m(2026, 1), "L")).toBe(true);
  });

  it("die Grenze gilt für die Summe seit Beginn des Quartals und erst über 50.000 €", () => {
    const q2 = m(2026, 42);
    expect(zmGrenzmonat(q2, [50_000_00, 0, 0])).toBeNull();
    expect(zmGrenzmonat(q2, [50_000_01, -60_000_00, 0])).toEqual(m(2026, 4));
    expect(zmGrenzmonat(q2, [30_000_00, 15_000_00, 5_000_01])).toEqual(m(2026, 6));
    expect(vierQuartaleDavor(m(2026, 42))).toEqual([m(2026, 41), m(2025, 44), m(2025, 43), m(2025, 42)]);
    expect(vierQuartaleDavor(m(2026, 3))[0]).toEqual(m(2025, 44));
  });

  it("die Adresse nimmt Monat, Quartal und Jahr", () => {
    expect(["2026-05", "2026-Q2", "2026", "2026-13", "2026-Q5"].map(parseZmKey)).toEqual([m(2026, 5), m(2026, 42), m(2026, 45), null, null]);
  });
});
