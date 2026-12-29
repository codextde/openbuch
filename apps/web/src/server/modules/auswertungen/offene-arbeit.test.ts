import { expect, it } from "vitest";
import { offeneArbeit } from "./offene-arbeit.ts";
import type { OpenPosition } from "./reports.ts";

const posten = (open: number, dueDate: string, daysOverdue: number) => ({ open, dueDate, daysOverdue }) as OpenPosition;

it("trennt überfällige, bald fällige und spätere Rechnungen; Gutschriften und Angebote in Fremdwährung zählen nicht in die Summe", () => {
  const arbeit = offeneArbeit(
    {
      receivables: [
        posten(1_000, "2026-05-01", 45),
        posten(500, "2026-06-01", 14),
        posten(300, "2026-06-15", 0),
        posten(200, "2026-06-22", -7),
        posten(900, "2026-06-23", -8),
        posten(-400, "2026-05-01", 45),
      ],
      payables: [posten(700, "2026-06-30", -15), posten(100, "2026-06-10", 5), posten(-50, "2026-01-01", 165)],
    },
    [
      { listStatus: "offen", currency: "EUR", gross: 11_900 },
      { listStatus: "offen", currency: "USD", gross: 99_900 },
      { listStatus: "abgelaufen", currency: "EUR", gross: 5_000 },
      { listStatus: "entwurf", currency: "EUR", gross: 7_000 },
    ],
    3,
  );
  expect(arbeit).toEqual({
    rechnungsentwuerfe: 3,
    angebotsentwuerfe: 1,
    angebote: { anzahl: 2, summe: 11_900 },
    faellig: { anzahl: 2, summe: 500 },
    ueberfaellig: { anzahl: 2, summe: 1_500, seit: "2026-05-01" },
    zuZahlen: { anzahl: 2, summe: 800, naechste: "2026-06-10" },
  });
});
