import { describe, expect, it } from "vitest";
import type { Abwesenheit } from "./arten.ts";
import { kindKrankTage } from "./kind-krank.ts";

/* Kinderkrankengeld: Tage je Kind und Jahr, bis 2026 nach § 45 Abs. 2a, ab 2027 nach Abs. 2 SGB V */

const fehlt = (von: string, bis: string | null, kind?: string): Abwesenheit => ({
  id: `${von}-${kind}`,
  art: "kind_krank",
  von,
  bis,
  halbErster: false,
  halbLetzter: false,
  bescheinigungAb: null,
  folgtAuf: null,
  arbeitet: false,
  angaben: kind ? { kind } : {},
});
const person = { arbeitszeit: [800, 800, 800, 800, 800, 0, 0], feiertage: new Map([["2026-05-01", "Tag der Arbeit"]]) };

describe("Tage mit krankem Kind", () => {
  it("zählt Arbeitstage ohne Feiertage je Kind", () => {
    const stand = kindKrankTage(
      2026,
      [fehlt("2026-04-29", "2026-05-04", "Mia"), fehlt("2026-06-01", "2026-06-02", "Ben"), fehlt("2026-06-08", null)],
      person,
      "2026-06-09",
    );
    expect(stand).toEqual({
      ...{ jahr: 2026, jeKind: 15, gesamt: 35, tage: 7 },
      kinder: [
        { kind: "Mia", tage: 3 },
        { kind: "Ben", tage: 2 },
        { kind: "", tage: 2 },
      ],
    });
  });

  it("nimmt ab 2027 wieder die niedrigeren Grenzen und teilt am Jahreswechsel", () => {
    const wechsel = [fehlt("2026-12-30", "2027-01-05", "Mia")];
    expect(kindKrankTage(2026, wechsel, person, "2027-02-01").tage).toBe(2);
    expect(kindKrankTage(2027, wechsel, person, "2027-02-01")).toMatchObject({ jeKind: 10, gesamt: 25, tage: 3 });
  });
});
