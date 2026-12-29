import { expect, it } from "vitest";
import { fehlendeAuszugsmonate } from "./auszugsmonate.ts";

const monat = (m: string) => ({ periodFrom: `${m}-01`, periodTo: `${m}-28` });

it("nennt Monate ohne Kontoauszug bis zum letzten vollen Monat", () => {
  expect(fehlendeAuszugsmonate([monat("2026-10"), monat("2027-01")], "2027-03-15")).toEqual(["2026-11", "2026-12", "2027-02"]);
  expect(fehlendeAuszugsmonate([{ periodFrom: "2026-10-01", periodTo: "2026-12-31" }], "2027-01-31")).toEqual([]);
  expect(fehlendeAuszugsmonate([], "2027-01-31")).toEqual([]);
});
