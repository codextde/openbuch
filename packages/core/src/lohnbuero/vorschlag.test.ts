import { describe, expect, it } from "vitest";
import { type LohnbueroZahlung, suggestErstattung, suggestLohnbuero } from "./vorschlag.ts";

const offen: LohnbueroZahlung[] = [
  { art: "netto", betrag: 203_400, name: null, monat: "November 2026" },
  { art: "lohnsteuer", betrag: 61_200, name: null, monat: "November 2026" },
  { art: "sozialversicherung", betrag: 100_000, name: "AOK Bremen", monat: "November 2026" },
  { art: "sozialversicherung", betrag: 71_800, name: "Seekasse", monat: "November 2026" },
];
const tx = (amount: number, counterpartyName: string, purpose = "") => ({ amount, counterpartyName, purpose });
const art = (...angaben: Parameters<typeof tx>) => suggestLohnbuero(tx(...angaben), offen)?.kind ?? null;

describe("Vorschlag für Zahlungen aus Lohnbuchungen", () => {
  it("erkennt Finanzamt und Krankenkasse am genauen Betrag", () => {
    expect(suggestLohnbuero(tx(-61_200, "Finanzamt Bremen"), offen)).toEqual({ kind: "lohnsteuer", reasons: ["Lohnsteuer der Lohnbuchung November 2026"] });
    expect(suggestLohnbuero(tx(-100_000, "AOK Bremen/Bremerhaven"), offen)).toEqual({
      kind: "sozialversicherung",
      reasons: ["Beiträge an AOK Bremen laut Lohnbuchung November 2026"],
    });
    expect(art(-71_800, "Seekasse Hamburg")).toBe("sozialversicherung");
    expect(art(-61_201, "Finanzamt Bremen")).toBeNull();
    expect(art(-61_200, "Stadtwerke")).toBeNull();
    expect(art(-71_800, "Stadtwerke")).toBeNull();
  });

  it("erkennt Nettolöhne am Verwendungszweck oder am ganzen offenen Betrag", () => {
    expect(art(-150_000, "Erika Beispiel", "Gehalt November")).toBe("lohn");
    expect(art(-203_400, "Erika Beispiel", "November")).toBe("lohn");
    expect(art(-150_000, "Erika Beispiel", "Miete November")).toBeNull();
    expect(art(-203_401, "Erika Beispiel", "Gehalt November")).toBeNull();
    // So schreiben auch freie Mitarbeiter und Lieferanten
    expect(art(-150_000, "Agentur Beispiel", "Vergütung November")).toBeNull();
    expect(art(-150_000, "Agentur Beispiel", "Entgelt laut Vertrag")).toBeNull();
    expect(art(-203_400, "Erika Beispiel", "Entgelt November")).toBe("lohn");
  });

  it("schlägt für Eingänge und ohne offene Posten nichts vor", () => {
    expect(art(61_200, "Finanzamt Bremen")).toBeNull();
    expect(suggestLohnbuero(tx(-61_200, "Finanzamt Bremen"), [])).toBeNull();
  });
});

describe("Vorschlag für den Eingang einer Erstattung", () => {
  const antraege = [
    { betrag: 84_000, kasse: "Techniker Krankenkasse", umlage: "u1", monat: "Mai 2026" },
    { betrag: 127_604, kasse: "Techniker Krankenkasse", umlage: "u2", monat: "April 2026" },
    { betrag: 84_000, kasse: "Seekasse", umlage: "u1", monat: "Juni 2026" },
  ];
  const eingang = (betrag: number, wer: string) => suggestErstattung(tx(betrag, wer), antraege);

  it("erkennt einen Antrag oder alle einer Kasse zusammen", () => {
    expect(eingang(84_000, "Seekasse Hamburg")).toEqual({ kind: "aagErstattung", reasons: ["Erstattung U1 für Juni 2026, beantragt bei Seekasse"] });
    expect(suggestErstattung(tx(211_604, "Techniker Krankenkasse"), antraege.slice(0, 2))?.reasons).toEqual([
      "2 Erstattungen zusammen, beantragt bei Techniker Krankenkasse",
    ]);
  });

  it("schlägt bei fremden Absendern, anderen Beträgen und Abbuchungen nichts vor", () => {
    expect([eingang(84_000, "Stadtwerke"), eingang(84_001, "Seekasse"), eingang(-84_000, "Seekasse")]).toEqual([null, null, null]);
  });
});
