import { describe, expect, it } from "vitest";
import { fuelleToepfe, type Topf, type TopfEingang, type TopfRegel } from "./toepfe.ts";

const regel = (r: Partial<TopfRegel>): TopfRegel => ({
  ...{ ab: "2026-01-01", art: "prozent", satz: null, betrag: null, ziel: null, konten: [], kontakte: [], arten: [], aktiv: true },
  ...r,
});
const topf = (id: string, regeln: TopfRegel[], rest: Partial<Topf> = {}): Topf => ({ id, regeln, bewegungen: [], ...rest });
const eingang = (betrag: number, rest: Partial<TopfEingang> = {}): TopfEingang => ({
  ...{ umsatzId: `u${betrag}`, datum: "2026-02-01", betrag, steuer: 0, konto: "giro", kontakt: null, art: "rechnung" },
  ...rest,
});
const stand = (toepfe: Topf[], eingaenge: TopfEingang[]) => Object.fromEntries(fuelleToepfe(toepfe, eingaenge).stand);

describe("fuelleToepfe", () => {
  const ust = topf("ust", [regel({ art: "umsatzsteuer" })]);
  const est = topf("est", [regel({ art: "netto", satz: 3_000 })]);

  it("legt die Umsatzsteuer genau und den Prozentsatz vom Netto zurück", () => {
    expect(stand([ust, est], [eingang(119_00, { steuer: 19_00 }), eingang(107_00, { steuer: 7_00 }), eingang(50_01)])).toEqual({ ust: 26_00, est: 75_00 });
  });

  it("nimmt bei einer Rücklastschrift den Anteil zurück, nie unter null", () => {
    const zurueck = eingang(-119_00, { steuer: -19_00, datum: "2026-02-10" });
    expect(stand([ust, est], [eingang(119_00, { steuer: 19_00 }), zurueck])).toEqual({ ust: 0, est: 0 });
    expect(stand([ust, est], [zurueck])).toEqual({ ust: 0, est: 0 });
  });

  it("beachtet Konto, Kontakt und Art", () => {
    const eng = topf("t", [regel({ satz: 1_000, konten: ["giro"], kontakte: ["k1"], arten: ["rechnung"] })]);
    const richtig = { kontakt: "k1" };
    expect(stand([eng], [eingang(100_00, richtig)])).toEqual({ t: 10_00 });
    for (const falsch of [{ ...richtig, konto: "paypal" }, {}, { ...richtig, art: "offen" }]) expect(stand([eng], [eingang(100_00, falsch)])).toEqual({ t: 0 });
  });

  it("verteilt mit der Fassung, die am Tag des Eingangs galt, und hält angehaltene Töpfe an", () => {
    const t = topf("t", [regel({ satz: 1_000 }), regel({ ab: "2026-03-01", satz: 2_000 }), regel({ ab: "2026-04-01", satz: 2_000, aktiv: false })]);
    const an = (datum: string) => eingang(100_00, { datum, umsatzId: datum });
    expect(stand([t], [an("2025-12-31"), an("2026-02-28"), an("2026-03-01"), an("2026-04-01")])).toEqual({ t: 30_00 });
    const amSelbenTag = topf("t", [regel({ satz: 1_000 }), regel({ satz: 5_000 })]);
    expect(stand([amSelbenTag], [an("2026-01-01")])).toEqual({ t: 50_00 });
  });

  it("hört beim Ziel auf und füllt nach einer Entnahme wieder nach", () => {
    const t = topf("t", [regel({ art: "betrag", betrag: 60_00, ziel: 100_00 })], { bewegungen: [{ datum: "2026-02-15", betrag: -80_00 }] });
    const an = (datum: string) => eingang(500_00, { datum, umsatzId: datum });
    expect(stand([t], [an("2026-02-01"), an("2026-02-02")])).toEqual({ t: 20_00 });
    expect(stand([t], [an("2026-02-01"), an("2026-02-02"), an("2026-03-01"), an("2026-03-02")])).toEqual({ t: 100_00 });
  });

  it("ändert mit einem neuen Ziel nichts an dem, was vorher verteilt wurde", () => {
    const voll = regel({ satz: 10_000, ziel: 100_00 });
    const an = (datum: string) => eingang(80_00, { datum, umsatzId: datum });
    const vorher = [an("2026-02-01"), an("2026-02-02")];
    expect(stand([topf("t", [voll])], vorher)).toEqual({ t: 100_00 });
    for (const ziel of [50_00, 500_00, null])
      expect(stand([topf("t", [voll, regel({ ab: "2026-03-01", satz: 10_000, ziel })])], vorher)).toEqual({ t: 100_00 });
    expect(stand([topf("t", [voll, regel({ ab: "2026-03-01", satz: 10_000, ziel: 150_00 })])], [...vorher, an("2026-03-01")])).toEqual({ t: 150_00 });
    expect(stand([topf("t", [voll, regel({ ab: "2026-03-01", satz: 10_000, ziel: 50_00 })])], [...vorher, an("2026-03-01")])).toEqual({ t: 100_00 });
  });

  it("nimmt den festen Betrag einmal je Eingang, auch wenn er mehrere Rechnungen bezahlt", () => {
    const fest = topf("fest", [regel({ art: "betrag", betrag: 50_00 })]);
    const teil = (betrag: number, mehr: Partial<TopfEingang> = {}) => eingang(betrag, { umsatzId: "u1", ...mehr });
    expect(fuelleToepfe([fest], [teil(100_00), teil(200_00)]).anteile).toEqual([{ topfId: "fest", umsatzId: "u1", datum: "2026-02-01", betrag: 50_00 }]);
    expect(stand([fest], [teil(30_00), teil(10_00)])).toEqual({ fest: 40_00 });
    // Rechnung abzüglich einer Gutschrift: ein Eingang über 80 €
    expect(stand([fest], [teil(100_00), teil(-20_00)])).toEqual({ fest: 50_00 });
    expect(stand([fest], [teil(100_00), teil(200_00), eingang(-300_00, { umsatzId: "u2", datum: "2026-02-03" })])).toEqual({ fest: 0 });
  });

  it("verteilt nie mehr, als hereinkam, und die Reihenfolge entscheidet", () => {
    const fest = topf("fest", [regel({ art: "betrag", betrag: 80_00 })]);
    const alles = topf("alles", [regel({ satz: 5_000 })]);
    expect(stand([fest, alles], [eingang(100_00)])).toEqual({ fest: 80_00, alles: 20_00 });
    expect(stand([alles, fest], [eingang(100_00)])).toEqual({ alles: 50_00, fest: 50_00 });
    expect(fuelleToepfe([fest, alles], [eingang(100_00)]).anteile.map((a) => a.betrag)).toEqual([80_00, 20_00]);
  });
});
