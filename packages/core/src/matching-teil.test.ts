import { describe, expect, it } from "vitest";
import { eindeutigeRechnungszahlung, faelligeTeile, type MatchTransaction, type OpenItem, ratenStand, suggestMatches } from "./index.ts";

/** Raten und Sicherheitseinbehalt: Der Kunde überweist den fälligen Teil, nicht den ganzen offenen Betrag */
const rechnung = (over: Partial<OpenItem> = {}): OpenItem => ({
  type: "invoice",
  id: "r31",
  number: "2026-031",
  date: "2026-09-05",
  dueDate: "2026-09-19",
  open: 11_900_00,
  faelligeTeile: [11_305_00],
  partyName: "Nordwerk Software GmbH",
  partyIbans: [],
  ...over,
});

const umsatz = (over: Partial<MatchTransaction> = {}): MatchTransaction => ({
  bookingDate: "2026-09-18",
  amount: 11_305_00,
  counterpartyName: "NORDWERK SOFTWARE GMBH",
  purpose: "Rechnung 2026-031",
  ...over,
});

const eindeutig = (tx: MatchTransaction, items: OpenItem[], currency = "EUR") =>
  eindeutigeRechnungszahlung({ ...tx, currency }, suggestMatches(tx, items, items.length));

describe("Zahlung über den fälligen Teil einer Rechnung", () => {
  it("genau der fällige Teil mit der Rechnungsnummer: eindeutig, mit eigener Begründung", () => {
    const treffer = eindeutig(umsatz(), [rechnung()]);
    expect(treffer).toMatchObject({ item: { id: "r31" }, amount: 11_305_00 });
    expect(treffer?.reasons).toContain("Betrag stimmt mit dem fälligen Teil");
  });

  it("ohne Nummer, mit anderem Betrag oder in anderer Währung: nur ein Vorschlag", () => {
    expect(eindeutig(umsatz({ purpose: "Danke" }), [rechnung()])).toBeNull();
    expect(eindeutig(umsatz({ amount: 11_300_00 }), [rechnung()])).toBeNull();
    expect(eindeutig(umsatz(), [rechnung()], "USD")).toBeNull();
    // Ohne Raten und Einbehalt bleibt derselbe Betrag eine Teilzahlung
    expect(eindeutig(umsatz(), [rechnung({ faelligeTeile: undefined })])).toBeNull();
  });

  it("hat ein anderer Posten denselben Betrag, ganz oder als fälligen Teil: kein Treffer", () => {
    expect(eindeutig(umsatz(), [rechnung(), rechnung({ id: "r32", number: "2026-032", open: 11_305_00, faelligeTeile: undefined })])).toBeNull();
    expect(eindeutig(umsatz(), [rechnung(), rechnung({ id: "r32", number: "2026-032", open: 20_000_00 })])).toBeNull();
  });
});

describe("faelligeTeile", () => {
  const raten = (...tage: string[]) => ratenStand({ installments: tage.map((dueDate) => ({ dueDate, amount: 100_00 })), calledOn: null }, tage.length * 100_00);

  it("nennt die nächste Rate und die Summe der überfälligen", () => {
    const stand = raten("2026-10-01", "2026-11-01", "2026-12-01");
    expect(faelligeTeile(stand, "2026-09-15")).toEqual([100_00]);
    expect(faelligeTeile(stand, "2026-11-15")).toEqual([100_00, 200_00]);
  });

  it("nennt nichts, was schon der ganze offene Betrag ist", () => {
    expect(faelligeTeile(raten("2026-10-01"), "2026-09-15")).toEqual([]);
    expect(faelligeTeile(raten("2026-10-01", "2026-11-01"), "2026-12-15")).toEqual([100_00]);
  });
});
