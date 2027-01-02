import { describe, expect, it } from "vitest";
import type { KartenAngabe, KartenGruppe } from "../../server/modules/zahlungsdienstleister/index.ts";
import { ersteWahl, gewaehlterBetrag, gruppenText, guthabenText, standDer, summenText, type Wahl } from "./texte.ts";

const glatt = (text: string) => text.replaceAll("\u00a0", " ");
const zeile = (id: string, genannt: number | null, vorschlag: number | null, teile: Partial<KartenAngabe> = {}): KartenAngabe => ({
  ...{ id, tag: "2026-07-03", name: `Shop ${id}`, text: "Kartenzahlung", genannt, grund: "", vorschlag, freierBetrag: genannt === null, ohneTag: false },
  ...teile,
});

describe("Auswahl je Buchung", () => {
  it("beginnt mit dem Vorschlag und lässt offen, wozu es keinen gibt", () => {
    expect([zeile("a", 500, -500), zeile("b", 500, 500), zeile("c", 500, null), zeile("d", null, null), zeile("e", 500, 0)].map(ersteWahl)).toEqual([
      { richtung: "raus", betrag: "5,00" },
      { richtung: "rein", betrag: "5,00" },
      { richtung: "offen", betrag: "5,00" },
      { richtung: "offen", betrag: "" },
      { richtung: "aus", betrag: "5,00" },
    ]);
    // Ohne Tag kann sie nicht ins Konto
    expect(ersteWahl(zeile("f", 500, -500, { ohneTag: true })).richtung).toBe("aus");
  });

  it("nimmt den genannten Betrag und fragt nur nach einem, den der Anbieter nicht nennt", () => {
    const raus = (betrag: string): Wahl => ({ richtung: "raus", betrag });
    expect(gewaehlterBetrag(zeile("a", 500, null), raus("99,00"))).toBe(-500);
    expect(["12,50", "", "0", "-3", "x"].map((b) => gewaehlterBetrag(zeile("x", null, null), raus(b)))).toEqual([-1_250, null, null, null, null]);
    expect(gewaehlterBetrag(zeile("a", 500, null), { richtung: "aus", betrag: "" })).toBe(0);
  });

  it("sagt, ob die Auswahl zum Guthaben passt, sobald jede Buchung entschieden ist", () => {
    const zeilen = [zeile("a", -500, -500), zeile("x", null, null)];
    const gruppe: KartenGruppe = { art: "abschnitt", unterschied: -510, zeilen };
    const text = (x: Wahl) => {
      const stand = standDer(zeilen, (z) => (z.id === "x" ? x : ersteWahl(z)));
      return [stand.entscheidungen.length, glatt(summenText(gruppe, stand))];
    };
    expect(text({ richtung: "offen", betrag: "" })).toEqual([1, ""]);
    expect(text({ richtung: "raus", betrag: "0,10" })).toEqual([2, "Zusammen -5,10 €: Das passt zum Guthaben."]);
    expect(text({ richtung: "aus", betrag: "" })).toEqual([2, expect.stringContaining("Die Differenz von 0,10 € bleibt am Konto stehen")]);
    expect(glatt(gruppenText("Pleo", gruppe))).toContain("änderte sich um -5,10 €");
  });
});

it("vergleicht das Guthaben beim Anbieter mit dem Stand in OpenBuch und nennt, was niemand erklärt", () => {
  const guthaben = { betrag: 46_430, am: "2026-07-03T10:00:00.000Z" };
  const text = (inOpenBuch: number | null, differenz: number | null) => glatt(guthabenText("Pleo", { guthaben, inOpenBuch, differenz }));
  expect(guthabenText("Pleo", null)).toBe("");
  expect(text(null, null)).toMatch(/Guthaben laut Pleo am .*464,30/);
  expect(text(46_430, 0)).toContain("denselben Stand");
  expect(text(47_000, 0)).toContain("470,00 €; den Rest erklären wartende Buchungen");
  expect(text(47_000, -570)).toContain("5,70 € Differenz erklärt keine Buchung");
});
