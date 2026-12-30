import { describe, expect, it } from "vitest";
import { ibanMitteilung, type PartnerUmsatz, zahlungspartner } from "./zahlungspartner.ts";

const TELEKOM = "DE12500105170648489890";
const EIGEN = "DE75512108001245126199";
const u = (counterpartyName: string, amount: number, rest: Partial<PartnerUmsatz> = {}): PartnerUmsatz => ({
  counterpartyName,
  counterpartyIban: null,
  type: null,
  purpose: "",
  amount,
  bookingDate: "2026-05-01",
  ...rest,
});

describe("zahlungspartner", () => {
  it("fasst je Partner zusammen, Abbucher zuerst, und nimmt den jüngsten Namen", () => {
    const liste = zahlungspartner(
      [
        u("Kunde A", 10_000, { bookingDate: "2026-04-01" }),
        u("Telekom Deutschland GmbH", -5_000, { counterpartyIban: "DE12 5001 0517 0648 4898 90", type: "SEPA-Lastschrift", bookingDate: "2026-06-01" }),
        u("TELEKOM", -4_000, { counterpartyIban: TELEKOM, type: "FOLGELASTSCHRIFT" }),
        u("kunde  a", 20_000),
      ],
      new Set([EIGEN]),
    );
    expect(liste).toEqual([
      { schluessel: `einzug:${TELEKOM}`, art: "einzug", name: "Telekom Deutschland GmbH", iban: TELEKOM, anzahl: 2, letzte: "2026-06-01", summe: -9_000 },
      { schluessel: "zahler:kunde a", art: "zahler", name: "kunde  a", iban: null, anzahl: 2, letzte: "2026-05-01", summe: 30_000 },
    ]);
  });

  it("lässt eigene Aufträge, Bankgebühren, Karten und eigene Konten weg", () => {
    const namen = zahlungspartner(
      [
        u("Lieferant", -100, { type: "SEPA-Überweisung" }),
        u("Lieferant", -100, { type: "SEPA-Überweisung" }),
        u("Tankstelle", -100, { type: "Kartenzahlung" }),
        u("Sparkasse", -100, { type: "Entgeltabschluss" }),
        u("Tagesgeld", -100, { counterpartyIban: EIGEN, type: "Lastschrift" }),
        u("Einmal ohne Buchungsart", -100),
        u("Rückgabe", 100, { type: "SEPA-Rücklastschrift" }),
        u("Zweimal ohne Buchungsart", -100),
        u("Zweimal ohne Buchungsart", -100),
        u("Einmaliger Einzug", -100, { type: "Lastschrifteinzug" }),
        u("Neukunde", 100, { type: "SEPA-Überweisungsgutschrift" }),
      ],
      new Set([EIGEN]),
    ).map((p) => p.name);
    expect(namen).toEqual(["Zweimal ohne Buchungsart", "Einmaliger Einzug", "Neukunde"]);
  });

  it("bittet Abbucher um den Einzug vom neuen Konto, Zahler um die Überweisung dorthin", () => {
    const angaben = { firma: "Beispiel GmbH", alt: "DE1", neu: "DE2", ab: "1. Januar 2027", kontoinhaber: "Beispiel GmbH" };
    expect(ibanMitteilung({ art: "einzug", ...angaben }).text).toContain("SEPA-Lastschriftmandat");
    const { betreff, text } = ibanMitteilung({ art: "zahler", ...angaben });
    expect(betreff).toBe("Neue Bankverbindung von Beispiel GmbH");
    expect(text).toContain("ab dem 1. Januar 2027");
    expect(text).toContain("Daueraufträge");
  });
});
