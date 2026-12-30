import { describe, expect, it } from "vitest";
import { fahrerAm, fahrerzeitraumFehler, type Fahrerzeitraum } from "./fahrzeugfahrer.ts";

const erika: Fahrerzeitraum = { fahrerId: "erika", von: "2026-04-01", bis: "2027-06-30" };
const jonas: Fahrerzeitraum = { fahrerId: "jonas", von: "2027-07-01", bis: null };
const fehler = (...zeilen: Fahrerzeitraum[]) => Object.entries(fahrerzeitraumFehler(zeilen)).flatMap(([feld, text]) => (text ? [`${feld}: ${text}`] : []));

describe("Fahrer eines Firmenwagens je Zeitraum", () => {
  it("findet den Fahrer des Tages, am ersten und am letzten Tag", () => {
    const am = (tag: string) => fahrerAm([jonas, erika], tag)?.fahrerId ?? null;
    expect(["2026-03-31", "2026-04-01", "2027-06-30", "2027-07-01", "2031-01-01"].map(am)).toEqual([null, "erika", "erika", "jonas", "jonas"]);
  });

  it("nimmt aneinander grenzende Zeiträume an und nennt Überschneidungen, auch bei offenem Ende", () => {
    expect(fehler(erika, jonas)).toEqual([]);
    expect(fehler({ ...erika, bis: null }, jonas)).toEqual(["1.von: In diesem Zeitraum fährt schon jemand. Je Tag gibt es einen Fahrer."]);
    expect(fehler(jonas, { ...erika, bis: "2027-07-01" })).toEqual(["1.von: In diesem Zeitraum fährt schon jemand. Je Tag gibt es einen Fahrer."]);
  });

  it("verlangt Fahrer und Beginn und ein Ende nach dem Beginn", () => {
    expect(fehler({ fahrerId: "", von: "", bis: null })).toEqual(["0.fahrerId: Wähl, wer den Wagen fährt.", "0.von: Trag ein, ab wann."]);
    expect(fehler({ ...erika, bis: "2026-03-31" })).toEqual(["0.bis: Das Ende liegt vor dem Beginn."]);
  });
});
