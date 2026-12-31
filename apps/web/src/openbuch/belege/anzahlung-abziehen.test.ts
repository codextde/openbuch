import { expect, it } from "vitest";
import type { PositionState } from "../../routes/_app/belege/-beleg-positionen.ts";
import { abziehbar } from "./AnzahlungAbziehen.tsx";

const offen = [{ documentId: "d1", datum: "2026-09-01", text: "AR-1", taxRate: 1900, net: 1000_00 }];
const position = (net: number, category: PositionState["category"] = "geleisteteAnzahlung") => ({ category, taxRate: 1900 as const, net });

it("bietet nur an, was die Positionen noch nicht abziehen", () => {
  expect(abziehbar(offen, [position(3000_00, "software")]).map((a) => a.net)).toEqual([1000_00]);
  expect(abziehbar(offen, [position(-400_00)]).map((a) => a.net)).toEqual([600_00]);
  expect(abziehbar(offen, [position(-1000_00)])).toEqual([]);
});

it("schweigt an einer weiteren Anzahlungsrechnung", () => {
  expect(abziehbar(offen, [position(500_00)])).toEqual([]);
});
