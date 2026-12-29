import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS } from "../kontenplan.ts";
import { KATEGORIE_HILFE, KATEGORIE_STICHWORTE, kategorienToCsv, kategorieZeilen } from "./index.ts";

describe("Erklärung der Kategorien", () => {
  it("nennt in einem Verweis nur Kategorien, die es gibt", () => {
    // Der Name ohne Zusatz in Klammern genügt
    const namen = new Set<string>(EXPENSE_CATEGORY_KEYS.flatMap((k) => [EXPENSE_CATEGORIES[k].label, EXPENSE_CATEGORIES[k].label.replace(/ \(.*/, "")]));
    // Bereiche des Programms, Kurzformen und die Gruppen der Auswahl
    const sonst = [
      "Pauschalen",
      "Darlehen",
      "Lohn",
      "Kfz",
      "Personal",
      "Sonstiges",
      "Wareneinkauf",
      "Bezugsnebenkosten",
      "Ausgangsfrachten",
      "Hardware",
      "Anlagegut",
    ];
    for (const kategorie of EXPENSE_CATEGORY_KEYS) {
      const { was, nicht = "" } = KATEGORIE_HILFE[kategorie];
      expect(was, kategorie).toMatch(/[.]$/);
      for (const [, name] of nicht.matchAll(/„([^“]+)“/g)) expect(namen.has(name!) || sonst.includes(name!), `${kategorie}: ${name}`).toBe(true);
    }
  });

  it("nennt die Grenzen, wie sie im Gesetz stehen", () => {
    // § 8 Nr. 1 Buchst. d Satz 2 Doppelbuchst. bb, § 36 Abs. 3 GewStG
    expect(KATEGORIE_HILFE.elektroLeasing.was).toMatch(/Plug-in-Hybride bis 50 g CO2 je Kilometer oder ab 80 km/);
    // H 6.13 EStH: Peripheriegeräte sind nicht selbständig nutzbar
    expect(KATEGORIE_HILFE.hardware.beispiele).not.toContain("Monitor");
    expect(KATEGORIE_STICHWORTE.anlage).toContain("Monitor");
    // § 8 Abs. 2 Satz 11 EStG: „nicht übersteigen“ ist eine Freigrenze
    expect(KATEGORIE_HILFE.personalFreiwillig.nicht).toMatch(/Freigrenze: Ist es mehr, gehört der ganze Betrag/);
  });

  it("führt jedes Stichwort nur bei einer Kategorie", () => {
    const woerter = Object.values(KATEGORIE_STICHWORTE).flatMap((liste) => liste.map((wort) => wort.toLowerCase()));
    expect(woerter.filter((wort, i) => woerter.indexOf(wort) !== i)).toEqual([]);
  });

  it("listet jede Kategorie einmal, als CSV mit beiden Kontenrahmen", () => {
    const zeilen = kategorieZeilen(
      (k) => EXPENSE_CATEGORY_KEYS.indexOf(k as never),
      () => "Gruppe",
      { telefon: "Telekommunikation" },
    );
    expect(zeilen).toHaveLength(EXPENSE_CATEGORY_KEYS.length);
    expect(zeilen.find((z) => z.label === "Telefon")).toMatchObject({ SKR03: "4920", SKR04: "6805", euer: "Telekommunikation" });
    expect(zeilen.find((z) => z.label.startsWith("Anlagegut"))).toMatchObject({ SKR03: "je Art", SKR04: "je Art" });
    const csv = kategorienToCsv(zeilen);
    expect(csv).toContain("Reinigung;4250;6330;");
    expect(csv.trim().split("\r\n")).toHaveLength(EXPENSE_CATEGORY_KEYS.length + 1);
  });
});
