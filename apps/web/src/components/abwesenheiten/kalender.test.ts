import { entgeltfortzahlung } from "@haben/core";
import { describe, expect, it } from "vitest";
import { dauer, lohnText, zeitText, zelle } from "./kalender.ts";
import { tageLesen } from "./UrlaubDialoge.tsx";

const krank = {
  id: "a",
  art: "krank",
  von: "2026-04-01",
  bis: null,
  halbErster: false,
  halbLetzter: false,
  bescheinigungAb: null,
  folgtAuf: null,
  arbeitet: false,
} as const;
const person = {
  eintritt: "2026-03-30",
  austritt: null,
  arbeitszeit: [800, 800, 800, 800, 0, 0, 0],
  arbeitetFeiertags: false,
  abwesenheiten: [],
  ohneLohn: [],
};
const feiertage = new Map([["2026-04-06", "Ostermontag"]]);

describe("Kalender", () => {
  it("nennt je Tag, was gilt", () => {
    expect(zelle("2026-03-29", person, feiertage).ton).toBe("ausserhalb");
    expect(zelle("2026-04-06", person, feiertage)).toMatchObject({ ton: "feiertag", text: "Ostermontag" });
    // Freitag ist hier kein Arbeitstag
    expect(zelle("2026-04-03", person, feiertage).ton).toBe("frei");
    expect(zelle("2026-04-09", person, feiertage).ton).toBe("arbeit");
    expect(zelle("2026-04-12", person, feiertage).ton).toBe("frei");
    const urlaub = { ...krank, id: "u", art: "urlaub", von: "2026-04-07", bis: "2026-04-08", halbLetzter: true } as const;
    expect(zelle("2026-04-08", { ...person, abwesenheiten: [urlaub] }, feiertage)).toMatchObject({ kurz: "½U", text: "Urlaub, halber Tag", ton: "urlaub" });
    const [f] = entgeltfortzahlung([krank], person.eintritt);
    expect(zelle("2026-04-07", { ...person, abwesenheiten: [urlaub, krank], ohneLohn: f!.ohneLohn }, feiertage)).toMatchObject({
      kurz: "K",
      text: "Krank, ohne Lohn",
      ton: "weg",
    });
  });

  it("zählt Arbeitstage und sagt, was mit dem Lohn passiert", () => {
    expect(dauer({ von: "2026-04-01", bis: "2026-04-12" }, person, feiertage)).toEqual({ kalender: 12, arbeit: 5 });
    expect(zeitText({ von: "2026-04-01", bis: "2026-04-01" })).toBe("01.04.2026");
    expect(lohnText(krank, entgeltfortzahlung([krank], "2020-01-01")[0])).toBe("Lohn bis 12.05.2026, ab 13.05.2026 Krankengeld.");
    expect(lohnText(krank, entgeltfortzahlung([krank], person.eintritt)[0])).toContain("Ohne Lohn bis 26.04.2026");
    expect(lohnText({ ...krank, art: "elternzeit", arbeitet: true }, undefined)).toContain("Teilzeit");
  });

  it("liest halbe Tage", () => {
    expect([tageLesen("12,5"), tageLesen("-2"), tageLesen("1,25"), tageLesen("x")]).toEqual([125, -20, null, null]);
  });
});
