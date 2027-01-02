import { describe, expect, it } from "vitest";
import { antwortText, type Frage, guthabenText, type Lesartantwort, verschiedene } from "./texte.ts";

/* Die Frage zur Richtung: Ein Mensch kennt seine Käufe, nicht die Vorzeichen einer Schnittstelle */

const antwort = (lesart: Lesartantwort["lesart"], betraege: Record<string, [text: string, betrag: number]>, dagegen = 0): Lesartantwort => ({
  ...{ lesart, dagegen, danachOffen: 0 },
  zeilen: Object.entries(betraege).map(([id, [text, betrag]]) => ({ id, tag: "2026-07-03", name: text === "Kartenzahlung" ? `Shop ${id}` : "", text, betrag })),
});
const frage = (...antworten: Lesartantwort[]): Frage => ({ antworten, vorausgewaehlt: false, belegt: null, anlass: "" });
const texte = (f: Frage) => verschiedene(f).map((a, _, alle) => [a.lesart, antwortText(a, alle).replaceAll("\u00a0", " ")]);

describe("Antworten zur Auswahl", () => {
  it("zeigt zwei Lesarten, die an allen Buchungen dasselbe ergeben, als eine", () => {
    const [raus, rein] = [
      { a: ["Kartenzahlung", -1_000] as [string, number], b: ["Kartenzahlung", -500] as [string, number] },
      { a: ["Kartenzahlung, erstattet", 1_000] as [string, number], b: ["Kartenzahlung, erstattet", 500] as [string, number] },
    ];
    expect(texte(frage(antwort("plus", raus), antwort("ohne", raus), antwort("minus", rein)))).toEqual([
      ["plus", "Shop a, 10,00 €: Geld raus."],
      ["minus", "Shop a, 10,00 €: Geld rein."],
    ]);
  });

  it("nennt je Art ein Beispiel, an dem sich die Antworten unterscheiden", () => {
    const kauf = (betrag: number): [string, number] => ["Kartenzahlung", betrag];
    const load = (betrag: number): [string, number] => ["Aufladung vom Bankkonto", betrag];
    const f = frage(
      antwort("ohne", { k1: kauf(-1_000), k2: kauf(-900), load: load(200_000) }),
      antwort("minus", { k1: kauf(1_000), k2: kauf(900), load: load(200_000) }),
      antwort("plus", { k1: kauf(-1_000), k2: kauf(-900) }, 1),
    );
    expect(texte(f)).toEqual([
      ["ohne", "Shop k1, 10,00 €: Geld raus. Aufladung vom Bankkonto, 2.000,00 €: Geld rein."],
      ["minus", "Shop k1, 10,00 €: Geld rein. Aufladung vom Bankkonto, 2.000,00 €: Geld rein."],
      ["plus", "Shop k1, 10,00 €: Geld raus. Aufladung vom Bankkonto, 2.000,00 €: passt nicht dazu."],
    ]);
  });
});

describe("Guthaben beim Anbieter", () => {
  it("vergleicht es mit dem Stand in OpenBuch", () => {
    const guthaben = { betrag: 46_430, am: "2026-07-03T10:00:00.000Z" };
    expect(guthabenText("Pleo", null)).toBe("");
    expect(guthabenText("Pleo", { guthaben, inOpenBuch: null })).toMatch(/Guthaben laut Pleo am .*464,30/);
    expect(guthabenText("Pleo", { guthaben, inOpenBuch: 46_430 })).toContain("denselben Stand");
    expect(guthabenText("Pleo", { guthaben, inOpenBuch: 47_000 })).toContain("470,00");
  });
});
