import { describe, expect, it } from "vitest";
import { editorKreis, type Nummernstand } from "./nummernkreis.ts";

const stand: Nummernstand = {
  ...{ kind: "korrektur", contactId: "k1", korrekturformat: "RK-{JJJJ}-{NNN}", numberFormat: "RE-{JJJJ}-{NNN}" },
  ...{ numberRunning: false, numberMonthly: false, numberPerCustomer: true },
  numberCounters: { "2026": 9, "2026:k1": 3, "-2026": 6 },
  lastFinalized: { "-2026": { number: "RK-2026-006", issueDate: "2026-05-10" }, "2026:k1": { number: "RE-2026-003", issueDate: "2026-04-01" } },
};

describe("Nummernkreis im Editor", () => {
  it("eine Korrektur zählt im eigenen Kreis, samt Hinweis auf eine spätere", () => {
    expect(editorKreis(stand, "2026-05-01")).toEqual({
      ...{ format: "RK-{JJJJ}-{NNN}", naechste: 7, kundenkreis: false },
      spaeter: { number: "RK-2026-006", issueDate: "2026-05-10" },
    });
    expect(editorKreis(stand, "2027-01-02")).toMatchObject({ naechste: 1, spaeter: null });
  });

  it("ohne eigenen Kreis zählt sie wie eine Rechnung im Kreis des Kunden", () => {
    const erwartet = { format: "RE-{JJJJ}-{NNN}", naechste: 4, kundenkreis: true, spaeter: null };
    expect(editorKreis({ ...stand, korrekturformat: null }, "2026-05-01")).toEqual(erwartet);
    expect(editorKreis({ ...stand, kind: "rechnung" }, "2026-05-01")).toEqual(erwartet);
  });
});
