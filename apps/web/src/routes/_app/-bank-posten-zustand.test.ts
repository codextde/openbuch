import { describe, expect, it } from "vitest";
import { betragMitSkonto, type GewaehlterPosten, type Posten, postenFehler, skontoAngeboten, skontofrist, teilbetrag } from "./-bank-posten-zustand.ts";

const posten = (id: string, open: number, mehr: Partial<Posten> = {}) =>
  ({ type: "invoice", id, number: id, partyName: "Nordwind GmbH", date: "2026-03-01", open, gesamt: open, gruende: [], ...mehr }) as Posten;
const wahl = (p: Posten, betrag: string, skonto = false): GewaehlterPosten => ({ posten: p, betrag, skonto });
const umsatz = (open: number) => ({ id: "u", open, amount: open, bookingDate: "2026-03-10" });

describe("Teilbeträge mehrerer Posten", () => {
  it("bekommen das Vorzeichen des Postens, auch bei einer Ausgabe", () => {
    expect(teilbetrag(wahl(posten("r", 11900), "50,00"))).toBe(5000);
    expect(teilbetrag(wahl(posten("b", -11900, { type: "document" }), "50,00"))).toBe(-5000);
    expect(teilbetrag(wahl(posten("r", 11900), "fünfzig"))).toBeNull();
  });

  it("passen, solange sie zusammen nicht mehr als den Umsatz ausmachen", () => {
    const zwei = [wahl(posten("a", 11900), "119,00"), wahl(posten("b", 5000), "50,00")];
    expect(postenFehler(umsatz(16900), zwei)).toEqual({ candidate: null, "posten-a": null, "posten-b": null });
    // Der Rest des Umsatzes darf offen bleiben
    expect(postenFehler(umsatz(20000), zwei).candidate).toBeNull();
    expect(postenFehler(umsatz(15000), zwei).candidate).toMatch(/19,00\s€ zu viel/);
  });

  it("eine Gutschrift mindert die Summe, allein genügt sie nicht", () => {
    const gutschrift = wahl(posten("g", -1900), "19,00");
    expect(postenFehler(umsatz(10000), [wahl(posten("a", 11900), "119,00"), gutschrift]).candidate).toBeNull();
    expect(postenFehler(umsatz(10000), [gutschrift]).candidate).toBe("Wähle dazu einen Posten in Richtung der Zahlung.");
  });

  it("nennen je Zeile, was nicht stimmt", () => {
    const fehler = (betrag: string, skonto = false) => postenFehler(umsatz(11900), [wahl(posten("a", 11900), betrag, skonto)])["posten-a"];
    expect(fehler("")).toMatch(/Betrag/);
    expect(fehler("0")).toBe("Der Betrag darf nicht 0 sein.");
    expect(fehler("120,00")).toMatch(/Offen sind nur 119,00\s€/);
    expect(fehler("119,00", true)).toBe("Für Skonto muss weniger gezahlt sein, als offen ist.");
    expect(fehler("115,43", true)).toBeNull();
  });
});

describe("Skonto je Posten", () => {
  const stufen = [{ percent: 300, days: 10, paidBy: "2026-03-11", amount: 357, payable: 11543 }] as unknown as Posten["skonto"];

  it("gibt es auf Rechnungen und Ausgaben in Euro, nicht auf Gutschriften oder mit offener Korrektur", () => {
    expect(skontoAngeboten(posten("a", 11900))).toBe(true);
    expect(skontoAngeboten(posten("a", -11900))).toBe(false);
    expect(skontoAngeboten(posten("a", 11900, { currency: "USD" }))).toBe(false);
    expect(skontoAngeboten(posten("a", 11900, { openCorrections: [{ id: "k", number: "K1", open: -100 }] as unknown as Posten["openCorrections"] }))).toBe(
      false,
    );
    expect(skontoAngeboten(posten("b", -11900, { type: "document" }))).toBe(true);
    expect(skontoAngeboten(posten("v", -11900, { type: "ustva" }))).toBe(false);
  });

  it("nimmt in der Frist den vereinbarten Zahlbetrag", () => {
    const p = posten("a", 11900, { skonto: stufen });
    expect(skontofrist(p, "2026-03-11")?.payable).toBe(11543);
    expect(skontofrist(p, "2026-03-12")).toBeNull();
    expect(betragMitSkonto(umsatz(16543), [wahl(p, "119,00"), wahl(posten("b", 5000), "50,00")], p)).toBe("115,43");
  });

  it("nimmt ohne Vereinbarung, was die Auswahl zusammen zu viel hat", () => {
    const p = posten("a", 11900);
    expect(betragMitSkonto(umsatz(16543), [wahl(p, "119,00"), wahl(posten("b", 5000), "50,00")], p)).toBe("115,43");
    expect(betragMitSkonto(umsatz(16900), [wahl(p, "119,00"), wahl(posten("b", 5000), "50,00")], p)).toBeNull();
  });
});
