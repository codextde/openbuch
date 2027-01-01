import { describe, expect, it } from "vitest";
import { type KontoBewegung, kontokorrent, offeneVorgaenge, ohneAufgehobene } from "./kontokorrent.ts";

const zeile = (id: string, datum: string, art: KontoBewegung["art"], betrag: number, vorgang = id): KontoBewegung => ({
  id,
  datum,
  art,
  text: art,
  beleg: vorgang.toUpperCase(),
  vorgang,
  betrag,
});
const JAHR = { von: "2026-01-01", bis: "2026-12-31" };

describe("Konto eines Kunden oder Lieferanten", () => {
  const bewegungen = [
    zeile("z2", "2026-02-10", "zahlung", -9_800, "r2"),
    zeile("s2", "2026-02-10", "ausbuchung", -200, "r2"),
    zeile("r2", "2026-02-10", "beleg", 10_000),
    zeile("r1", "2025-12-20", "beleg", 11_900),
    zeile("z1", "2026-01-05", "zahlung", -11_900, "r1"),
    zeile("r3", "2026-11-01", "beleg", 5_000),
    zeile("r4", "2027-01-02", "beleg", 7_000),
  ];

  it("beginnt mit dem Vortrag, führt den Saldo mit und stellt den Beleg vor seine Zahlung", () => {
    const konto = kontokorrent(bewegungen, JAHR);
    expect(konto).toMatchObject({ anfang: 11_900, soll: 15_000, haben: 21_900, ende: 5_000 });
    expect(konto.zeilen.map(({ id, saldo }) => [id, saldo])).toEqual([
      ["z1", 0],
      ["r2", 10_000],
      ["s2", 9_800],
      ["z2", 0],
      ["r3", 5_000],
    ]);
  });

  it("nennt am Stichtag die offenen Vorgänge, ihre Summe ist der Saldo", () => {
    expect(offeneVorgaenge(bewegungen, "2025-12-31")).toMatchObject([{ beleg: "R1", datum: "2025-12-20", betrag: 11_900, offen: 11_900 }]);
    expect(offeneVorgaenge(bewegungen, "2026-12-31").reduce((s, v) => s + v.offen, 0)).toBe(kontokorrent(bewegungen, JAHR).ende);
  });

  it("lässt eine am selben Tag aufgehobene Zahlung weg, eine spätere Aufhebung bleibt", () => {
    const mit = (z: KontoBewegung, hebtAuf: string | null = null) => ({ ...z, hebtAuf });
    const liste = [
      mit(zeile("r", "2026-03-01", "beleg", 100)),
      mit(zeile("a", "2026-03-02", "zahlung", -100, "r")),
      mit(zeile("a-", "2026-03-02", "zahlung", 100, "r"), "a"),
      mit(zeile("b", "2026-03-03", "zahlung", -100, "r")),
      mit(zeile("b-", "2026-04-03", "zahlung", 100, "r"), "b"),
    ];
    expect(ohneAufgehobene(liste).map(({ id }) => id)).toEqual(["r", "b", "b-"]);
  });
});
