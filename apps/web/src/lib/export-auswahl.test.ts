import { describe, expect, it } from "vitest";
import { datevZeitraum, exportAbfrage, exportAdresse, exportWahl } from "./export-auswahl.ts";

const KALENDERJAHR = { beginnMonat: 1 };
const AB_OKTOBER = { beginnMonat: 10 };

describe("Zeitraum der Exporte", () => {
  it("ohne Angabe der vergangene Monat, auch über den Jahreswechsel und das Wirtschaftsjahr", () => {
    expect(exportWahl({}, KALENDERJAHR, new Date("2026-07-15T10:00:00Z"))).toMatchObject({ art: "m6", zeitraum: { von: "2026-06-01", bis: "2026-06-30" } });
    expect(exportWahl({}, KALENDERJAHR, new Date("2026-01-15T10:00:00Z"))).toMatchObject({ jahr: 2025, zeitraum: { von: "2025-12-01", bis: "2025-12-31" } });
    expect(exportWahl({}, AB_OKTOBER, new Date("2026-10-15T10:00:00Z"))).toMatchObject({ jahr: 2026, zeitraum: { von: "2026-09-01", bis: "2026-09-30" } });
    expect(exportWahl({}, AB_OKTOBER, new Date("2026-01-15T10:00:00Z"))).toMatchObject({ jahr: 2026, zeitraum: { von: "2025-12-01", bis: "2025-12-31" } });
  });

  it("freie Tage gelten wie angegeben, verdreht oder unvollständig das ganze Jahr", () => {
    const jetzt = new Date("2026-07-15T10:00:00Z");
    const frei = { zeitraum: "frei", von: "2026-02-10", bis: "2026-03-09" };
    expect(exportWahl(frei, KALENDERJAHR, jetzt)).toEqual({ jahr: 2026, art: "frei", zeitraum: { von: "2026-02-10", bis: "2026-03-09" } });
    expect(exportWahl({ ...frei, von: "2026-04-01" }, KALENDERJAHR, jetzt)).toMatchObject({ art: "jahr", zeitraum: { von: "2026-01-01", bis: "2026-12-31" } });
  });

  it("DATEV bekommt Monat, Quartal oder Jahr, keine freien Tage", () => {
    const wahl = (art: string) => datevZeitraum({ jahr: 2026, art, zeitraum: { von: "", bis: "" } });
    expect(["m3", "m11", "q2", "jahr", "frei"].map(wahl)).toEqual(["03", "11", "Q2", "", null]);
  });

  it("die Adresse trägt nur gesetzte Angaben, die Abfrage nimmt höchstens drei Kalenderjahre", () => {
    const z = { von: "2026-01-01", bis: "2026-03-31" };
    expect(exportAdresse("rechnungen", z, { nach: "zahlung" })).toBe("/api/exporte/rechnungen?von=2026-01-01&bis=2026-03-31&nach=zahlung");
    expect(exportAbfrage.safeParse(z).success).toBe(true);
    expect(exportAbfrage.safeParse({ von: "2023-12-31", bis: "2026-01-01" }).success).toBe(false);
    expect(exportAbfrage.safeParse({ von: "2026-03-31", bis: "2026-01-01" }).success).toBe(false);
    expect(exportAbfrage.safeParse({ von: "2026-02-30", bis: "2026-03-01" }).success).toBe(false);
  });
});
