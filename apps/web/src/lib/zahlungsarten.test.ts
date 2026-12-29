import { describe, expect, it } from "vitest";
import { zahlungsartNamen } from "./zahlungsarten.ts";

describe("Namen der Zahlungsarten", () => {
  it("übersetzt die Kürzel aller Anbieter, jeden Namen einmal, und lässt Unbekanntes weg", () => {
    expect(zahlungsartNamen(["card", "creditcard", "sepa_debit", "cartes_bancaires", "klarna"])).toEqual(["Karte", "SEPA-Lastschrift", "Klarna"]);
    expect(zahlungsartNamen(["card", "sepa_debit"], "en")).toEqual(["Card", "SEPA direct debit"]);
    expect(zahlungsartNamen(["constructor"])).toEqual([]);
  });
});
