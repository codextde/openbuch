import { describe, expect, it } from "vitest";
import { type OwnAccount, suggestDirectBooking } from "./matching-direkt.ts";

/* Firmenkarten: Ob eine Abbuchung die Auszahlung aufs Bankkonto ist, entscheidet die Art der Buchung, nicht die Notiz eines Mitarbeiters */

const konto = (provider: "pleo" | "pliant" | "stripe"): OwnAccount => ({ id: "1", name: "Karten", iban: null, purpose: "zahlungsdienstleister", provider });
const umsatz = (purpose: string, counterpartyName = "Parkhaus Mitte") => ({
  id: "t",
  bookingDate: "2026-07-03",
  amount: -5_000,
  counterpartyName,
  counterpartyIban: "",
  purpose,
});

describe("Vorschlag bei Firmenkarten", () => {
  it.each(["pleo", "pliant"] as const)("hält bei %s weder Notiz noch Händler für eine Auszahlung", (provider) => {
    expect(suggestDirectBooking(umsatz("Kartenzahlung · falsche Abbuchung, bitte prüfen"), konto(provider), [konto(provider)])).toBeNull();
    expect(suggestDirectBooking(umsatz("Kartenzahlung", "Payout Café"), konto(provider), [konto(provider)])).toBeNull();
    expect(suggestDirectBooking(umsatz("Auszahlung aufs Bankkonto · Rest Juli", ""), konto(provider), [konto(provider)])).toMatchObject({
      kind: "geldtransit",
    });
  });

  it("liest bei den übrigen Dienstleistern weiter Zweck und Gegenpartei", () => {
    expect(suggestDirectBooking(umsatz("po_1", "STRIPE PAYOUT"), konto("stripe"), [konto("stripe")])).toMatchObject({ kind: "geldtransit" });
  });
});
