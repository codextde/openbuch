import { describe, expect, it } from "vitest";
import { erinnerungAm, erinnerungKey, faelligText, nachAbschnitt } from "./faellig.ts";

const HEUTE = "2026-12-29";

describe("Fälligkeit von Aufgaben", () => {
  it("ordnet sie in Abschnitte und lässt leere weg", () => {
    const aufgaben = [null, "2026-12-28", HEUTE, "2027-01-05", "2027-01-06"].map((faelligAm) => ({ faelligAm }));
    expect(nachAbschnitt(aufgaben, HEUTE).map(({ abschnitt, aufgaben: liste }) => [abschnitt, liste.map((a) => a.faelligAm)])).toEqual([
      ["ueberfaellig", ["2026-12-28"]],
      ["heute", [HEUTE]],
      ["woche", ["2027-01-05"]],
      ["spaeter", ["2027-01-06"]],
      ["ohne", [null]],
    ]);
    expect(nachAbschnitt([], HEUTE)).toEqual([]);
  });

  it.each([
    [HEUTE, "Heute fällig"],
    ["2026-12-30", "Morgen fällig"],
    ["2026-12-28", "Seit gestern überfällig"],
    ["2026-12-19", "Seit 10 Tagen überfällig"],
    ["2027-02-01", "Fällig am 01.02.2027"],
  ])("nennt %s als „%s“", (faelligAm, text) => expect(faelligText(faelligAm, HEUTE)).toBe(text));

  it("rechnet die Erinnerung aus der Fälligkeit und erkennt sie wieder", () => {
    for (const [key, date] of [
      ["tag", "2027-01-08"],
      ["vortag", "2027-01-07"],
      ["woche", "2027-01-01"],
    ] as const) {
      const zeitpunkt = erinnerungAm(key, "2027-01-08", null);
      expect(zeitpunkt).toEqual({ date, hour: 8 });
      expect(erinnerungKey(zeitpunkt, "2027-01-08")).toBe(key);
    }
    expect(erinnerungAm("vortag", null, null)).toBeNull();
    expect(erinnerungAm("keine", "2027-01-08", null)).toBeNull();
    const eigene = { date: "2027-01-07", hour: 14 };
    expect(erinnerungAm("eigene", null, eigene)).toEqual(eigene);
    expect(erinnerungKey(eigene, "2027-01-08")).toBe("eigene");
    expect(erinnerungKey(null, null)).toBe("keine");
  });
});
