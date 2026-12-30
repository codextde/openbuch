import { expect, it } from "vitest";
import type { VatPosten } from "./ustva-posten.ts";
import { zahlungenUmhaengen } from "./ustva-ersetzt.ts";

const posten = (vatReturnId: string, month: number, betrag: number): VatPosten => ({
  vatReturnId,
  year: 2026,
  month,
  betrag,
  berichtigt: false,
  faellig: "2026-04-10",
});
const ERSETZT = new Map([["q1", { year: 2026, month: 41 }]]);

it("verteilt die Zahlung auf ein ersetztes Quartal auf dessen Monate, der Rest bleibt ohne Bezug", () => {
  const monate = [posten("jan", 1, 1_000), posten("feb", 2, 500), posten("apr", 4, 900)];
  const zahlung = { id: "z", vatReturnId: "q1", amount: -1_800, bookingDate: "2026-04-12" };
  expect(zahlungenUmhaengen(monate, [zahlung], ERSETZT)).toEqual([
    { ...zahlung, vatReturnId: "jan", amount: -1_000 },
    { ...zahlung, vatReturnId: "feb", amount: -500 },
    { ...zahlung, vatReturnId: null, amount: -300 },
  ]);
});

it("legt die Zahlungen der ersetzten Monate auf das Quartal und lässt andere stehen", () => {
  const ersetzt = new Map([
    ["jan", { year: 2026, month: 1 }],
    ["feb", { year: 2026, month: 2 }],
  ]);
  const zahlungen = [
    { id: "a", vatReturnId: "jan", amount: -400, bookingDate: "2026-02-12" },
    { id: "b", vatReturnId: "feb", amount: -300, bookingDate: "2026-03-12" },
    { id: "c", vatReturnId: null, amount: -50, bookingDate: "2026-03-12" },
  ];
  expect(zahlungenUmhaengen([posten("q1", 41, 1_000)], zahlungen, ersetzt).map((z) => [z.id, z.vatReturnId, z.amount])).toEqual([
    ["a", "q1", -400],
    ["b", "q1", -300],
    ["c", null, -50],
  ]);
  // Solange die richtige Meldung fehlt, hängt die Zahlung an keiner
  expect(zahlungenUmhaengen([], zahlungen.slice(0, 1), ersetzt)).toEqual([{ ...zahlungen[0], vatReturnId: null }]);
});
