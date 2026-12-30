import { describe, expect, it } from "vitest";
import { type NeuerUmsatz, sammelMeldung, umsatzArten, umsatzMeldung } from "./umsatz-art.ts";

/* Welcher Umsatz eine Benachrichtigung wert ist und was darin steht. Alle Daten sind erfunden */

const umsatz = (werte: Partial<NeuerUmsatz>): NeuerUmsatz => ({
  id: "u1",
  name: "Beispiel GmbH",
  zweck: "",
  typ: "",
  konto: "Geschäftskonto",
  kreditkarte: false,
  eigen: false,
  mitarbeiter: false,
  offen: true,
  betrag: 0,
  ...werte,
});
const grenzen = { eingangAb: 50_00, ausgangAb: 1000_00 };
const arten = (werte: Partial<NeuerUmsatz>) => umsatzArten(umsatz(werte), grenzen);

describe("umsatzArten", () => {
  it("meldet Eingänge und Abbuchungen ab dem eigenen Betrag", () => {
    expect(arten({ betrag: 50_00 })).toEqual(["eingang"]);
    expect(arten({ betrag: 49_99 })).toEqual([]);
    expect(arten({ betrag: -1000_00 })).toEqual(["ausgang"]);
    expect(arten({ betrag: -999_99 })).toEqual([]);
  });

  it("erkennt Kartenzahlungen am Text und am Kreditkartenkonto, solange kein Beleg da ist", () => {
    expect(arten({ betrag: -12_90, typ: "Kartenzahlung girocard" })).toEqual(["karte"]);
    expect(arten({ betrag: -12_90, kreditkarte: true })).toEqual(["karte"]);
    expect(arten({ betrag: -12_90, kreditkarte: true, offen: false })).toEqual([]);
    expect(arten({ betrag: -1200_00, kreditkarte: true })).toEqual(["karte", "ausgang"]);
    expect(arten({ betrag: 12_90, kreditkarte: true })).toEqual([]);
  });

  it("schweigt über Löhne und eigene Umbuchungen, auch bei großen Beträgen", () => {
    expect(arten({ betrag: -3200_00, mitarbeiter: true })).toEqual([]);
    expect(arten({ betrag: -3200_00, zweck: "Gehalt November" })).toEqual([]);
    expect(arten({ betrag: -3200_00, zweck: "Löhne 11/2026" })).toEqual([]);
    expect(arten({ betrag: -3200_00, typ: "SEPA-Überweisung SALA" })).toEqual([]);
    for (const zweck of [
      "Pfändung J. Muster 12/2026",
      "Vermögenswirksame Leistungen Muster",
      "Betriebsnummer 12345678 Beitrag 12/2026",
      "Steuernummer 1 Lohnsteuer 12/2026",
    ])
      expect(arten({ betrag: -3200_00, zweck }), zweck).toEqual([]);
    expect(arten({ betrag: 5000_00, eigen: true })).toEqual([]);
    expect(arten({ betrag: -5000_00, eigen: true })).toEqual([]);
  });

  it("schweigt auch, wenn die Bank einen Lohn zurückgibt; eine Vergütung, die eingeht, meldet es", () => {
    expect(arten({ betrag: 3200_00, mitarbeiter: true })).toEqual([]);
    expect(arten({ betrag: 3200_00, zweck: "RETURN/AC04 Gehalt November" })).toEqual([]);
    expect(arten({ betrag: 3200_00, zweck: "Vergütung Beratung RE-2026-0042" })).toEqual(["eingang"]);
  });

  it("meldet Rücklastschriften ohne Grenze", () => {
    expect(arten({ betrag: -19_00, typ: "Rücklastschrift" })).toEqual(["ruecklastschrift"]);
    expect(arten({ betrag: 19_00, zweck: "Lastschriftrueckgabe mangels Deckung" })).toEqual(["ruecklastschrift"]);
  });
});

/** Mit gewöhnlichen Leerzeichen, wie man sie tippt */
const lesbar = ({ titel, text }: { titel: string; text: string }) => ({ titel: titel.replaceAll("\u00a0", " "), text });

describe("Texte", () => {
  it("nennt Betrag, Gegenseite und bei der Karte, was zu tun ist", () => {
    expect(lesbar(umsatzMeldung("eingang", umsatz({ betrag: 119_00, zweck: "RE-2026-0042" })))).toEqual({
      titel: "119,00 € eingegangen von Beispiel GmbH",
      text: "Geschäftskonto · RE-2026-0042",
    });
    expect(lesbar(umsatzMeldung("karte", umsatz({ betrag: -12_90, name: "Baumarkt" }))).titel).toBe("Beleg fehlt: 12,90 € bei Baumarkt");
    expect(lesbar(umsatzMeldung("ausgang", umsatz({ betrag: -1500_00, name: "" }))).titel).toBe("1.500,00 € abgebucht");
  });

  it("fasst vieles zusammen", () => {
    const viele = ["A", "B", "C", "D", "A"].map((name, i) => umsatz({ id: String(i), betrag: 100_00, name }));
    expect(lesbar(sammelMeldung("eingang", viele))).toEqual({ titel: "5 Zahlungseingänge, zusammen 500,00 €", text: "A, B, C und 1 weitere" });
  });
});
