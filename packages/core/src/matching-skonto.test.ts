import { describe, expect, it } from "vitest";
import { lieferantenSkonto } from "./skonto-lieferant.ts";
import { type MatchTransaction, type OpenItem, suggestMatches } from "./matching.ts";

/** Skonto auf Belege im Bankabgleich: mit Bedingungen am Beleg und nach üblichem Satz. Alle Daten sind erfunden. */
const beleg = (angaben: Partial<OpenItem> = {}): OpenItem =>
  ({
    id: "b1",
    type: "document",
    number: "RE-7788",
    partyName: "Papierwerk Beispiel GmbH",
    date: "2026-10-01",
    dueDate: "2026-10-31",
    open: -119_000,
    currency: "EUR",
    ...angaben,
  }) as OpenItem;

const abbuchung = (angaben: Partial<MatchTransaction> = {}): MatchTransaction =>
  ({
    id: "t1",
    bookingDate: "2026-10-09",
    amount: -116_620,
    counterpartyName: "Papierwerk Beispiel GmbH",
    counterpartyIban: null,
    purpose: "Danke",
    ...angaben,
  }) as MatchTransaction;

describe("Skonto auf Belege", () => {
  const vereinbart = beleg({ skonto: lieferantenSkonto([{ days: 14, percent: 200 }], "2026-10-01", 119_000, "BY") });

  it("vereinbartes Skonto in der Frist zählt wie der genaue Betrag", () => {
    const [treffer] = suggestMatches(abbuchung(), [vereinbart]);
    expect(treffer).toMatchObject({ skonto: -2_380 });
    expect(treffer!.reasons.join(" ")).toContain("in der Frist");
  });

  it("nach der Frist nicht", () => {
    expect(suggestMatches(abbuchung({ bookingDate: "2026-10-20" }), [vereinbart])[0]?.skonto).toBeUndefined();
  });

  it("ohne Bedingungen genügt ein üblicher Satz mit Name oder Nummer", () => {
    const [name] = suggestMatches(abbuchung(), [beleg({ skontoVermutbar: true })]);
    expect(name).toMatchObject({ skonto: -2_380 });
    expect(name!.reasons.join(" ")).toMatch(/Betrag passt mit 2\s% Skonto/);
    const [nummer] = suggestMatches(abbuchung({ counterpartyName: "Zahlstelle Nord", purpose: "RE-7788" }), [beleg({ skontoVermutbar: true })]);
    expect(nummer).toMatchObject({ skonto: -2_380 });
  });

  it("der Betrag allein genügt nicht, ein unüblicher Satz ist kein Skonto", () => {
    expect(suggestMatches(abbuchung({ counterpartyName: "Fremde Firma AG" }), [beleg({ skontoVermutbar: true })])).toEqual([]);
    expect(suggestMatches(abbuchung({ amount: -110_000 }), [beleg({ skontoVermutbar: true })])[0]?.skonto).toBeUndefined();
    expect(suggestMatches(abbuchung(), [beleg()])[0]?.skonto).toBeUndefined();
  });

  it("ein Zahlungseingang ist nie eine Zahlung mit Skonto", () => {
    expect(suggestMatches(abbuchung({ amount: 116_620 }), [vereinbart])[0]?.skonto).toBeUndefined();
  });
});
