import { describe, expect, it } from "vitest";
import { buchungsSchluessel, REGEL_VORLAGEN, type RegelMerkmale, regelPasst, regelRang } from "./bank-regeln.ts";
import { kategorieArt, kategorieFehler } from "./direkt-kategorie.ts";

const regel = (mehr: Partial<RegelMerkmale> = {}): RegelMerkmale => ({
  richtung: "ausgang",
  gegenpartei: "",
  zweck: "",
  betragVon: null,
  betragBis: null,
  bankAccountId: null,
  ...mehr,
});
const umsatz = { bankAccountId: "giro", amount: -4_999, counterpartyName: "Telekom Deutschland GmbH", purpose: "Mobilfunk Kd-Nr. 4711  Rechnung" };

describe("Eigene Regeln im Bankabgleich", () => {
  it("treffen einen von mehreren Namen und den Zweck, ohne auf Groß- und Kleinschreibung zu achten", () => {
    expect(regelPasst(regel({ gegenpartei: "Vodafone, telekom" }), umsatz)).toBe(true);
    expect(regelPasst(regel({ gegenpartei: "Vodafone" }), umsatz)).toBe(false);
    expect(regelPasst(regel({ gegenpartei: "Telekom", zweck: "kd-nr. 4711 rechnung" }), umsatz)).toBe(true);
    expect(regelPasst(regel({ gegenpartei: "Telekom", zweck: "Festnetz" }), umsatz)).toBe(false);
  });

  it("treffen nicht mitten im Wort", () => {
    expect(regelPasst(regel({ gegenpartei: "O2" }), { ...umsatz, counterpartyName: "CO2 Ausgleich e. V." })).toBe(false);
    expect(regelPasst(regel({ gegenpartei: "O2" }), { ...umsatz, counterpartyName: "CO2 über O2 Germany" })).toBe(true);
  });

  it("achten auf Richtung, Konto und Betrag; die Grenzen zählen mit", () => {
    const telekom = regel({ gegenpartei: "Telekom", betragVon: 4_999, betragBis: 4_999 });
    expect(regelPasst(telekom, umsatz)).toBe(true);
    expect(regelPasst(telekom, { ...umsatz, amount: 4_999 })).toBe(false);
    expect(regelPasst(telekom, { ...umsatz, amount: -5_000 })).toBe(false);
    expect(regelPasst(telekom, { ...umsatz, amount: -4_998 })).toBe(false);
    expect(regelPasst(regel({ gegenpartei: "Telekom", bankAccountId: "karte" }), umsatz)).toBe(false);
  });

  it("ohne Text treffen sie nichts, sonst träfen sie alles", () => {
    expect(regelPasst(regel({ gegenpartei: " , " }), umsatz)).toBe(false);
  });

  it("die engere geht vor", () => {
    expect(regelRang(regel({ gegenpartei: "Telekom", zweck: "Mobilfunk", betragBis: 5_000 }))).toBeGreaterThan(regelRang(regel({ gegenpartei: "Telekom" })));
  });

  it("mitgelieferte Vorlagen sind so buchbar, wie sie dastehen", () => {
    expect(new Set(REGEL_VORLAGEN.map((v) => v.key)).size).toBe(REGEL_VORLAGEN.length);
    for (const v of REGEL_VORLAGEN) {
      expect(v.gegenpartei || v.zweck).not.toBe("");
      expect(v.art === "kategorie").toBe(v.kategorie !== undefined);
      if (!v.kategorie) continue;
      expect(kategorieFehler({ kategorie: v.kategorie, steuersatz: 0 }, false)).toBeNull();
      expect(kategorieArt(v.kategorie)).toBe(v.richtung === "eingang" ? "einnahme" : "ausgabe");
    }
  });
});

describe("Abgelehnte Vorschläge", () => {
  it("Schlüssel aus Art, Kategorie, Satz und eigenem Konto", () => {
    expect(buchungsSchluessel({ kind: "gebuehren" })).toBe("gebuehren");
    expect(buchungsSchluessel({ kind: "kategorie", kategorie: { kategorie: "software", steuersatz: 0 } })).toBe("kategorie:software:0");
    const ownAccount = { id: "k1", account: "4965", parentCategory: "software", name: "Lizenzen" };
    expect(buchungsSchluessel({ kind: "kategorie", kategorie: { kategorie: "software", steuersatz: 0, ownAccount } })).toBe("kategorie:software:0:k1");
  });
});
