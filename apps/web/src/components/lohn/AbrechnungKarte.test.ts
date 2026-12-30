import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type Abrechnung, AbrechnungKarte } from "./AbrechnungKarte.tsx";

// Die Server-Funktionen brauchen die Umgebung der App; geprüft wird hier nur das Markup des Entwurfs
vi.mock("../../server/functions/lohn.ts", () => ({
  entwurfLoeschenFn: {},
  entwurfNeuBerechnenFn: {},
  festschreibenFn: {},
  nachbuchenFn: {},
  stornierenFn: {},
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({}) }));

const entwurf = {
  id: "p1",
  stufe: "A",
  zahltag: "2026-11-30",
  brutto: 300000,
  lohnsteuer: 0,
  soli: 0,
  kirchensteuer: 0,
  svArbeitnehmer: 0,
  netto: 300000,
  auszahlung: 300000,
  steuertage: 30,
  eigenesEntgelt: null,
  svArbeitgeber: 0,
  hinweise: [],
  fehlend: [],
  veraltet: false,
  gegenpruefen: false,
  lockedAt: null,
  storno: null,
  gebucht: false,
  ueberholt: false,
  sv: {},
  year: 2026,
  bestandteile: [{ bezeichnung: "Gehalt", betrag: 300000, laufend: true, gesamtbrutto: true }],
  mitarbeiter: { lohn: { art: "ggf", monatsgehalt: 300000, eintritt: "2026-03-01" } },
} as unknown as Abrechnung;

describe("Entwurf einer Lohnabrechnung (#2108)", () => {
  it("hängt den Hinweis zum leeren Entgelt per aria-describedby an das Feld", () => {
    const html = renderToStaticMarkup(createElement(AbrechnungKarte, { p: entwurf, nummer: 1, name: "Erika Muster" }));
    const feld = /<label[^>]*for="([^"]+)"[^>]*>Entgelt dieses Monats<\/label>/.exec(html);
    expect(feld).not.toBeNull();
    const beschreibung = new RegExp(`<input[^>]*id="${feld![1]}"[^>]*>`).exec(html)?.[0].match(/aria-describedby="([^"]+)"/)?.[1] ?? "";
    const texte = beschreibung
      .split(" ")
      .map((id) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1]?.trim())
      .filter(Boolean);
    expect(texte).toContain("Leer lassen für das Monatsgehalt, im Teilmonat für den anteiligen Betrag.");
    expect(html).not.toContain("(leer: Monatsgehalt)");
  });

  it("zeigt Einmaliges als eigene Zeile und warnt, wenn das Entgelt über dem Monatsgehalt liegt", () => {
    const html = (p: Abrechnung) => renderToStaticMarkup(createElement(AbrechnungKarte, { p, nummer: 1, name: "Erika Muster" }));
    expect(html(entwurf)).not.toContain("als laufender Lohn versteuert");
    const mehr = { ...entwurf, brutto: 400000, eigenesEntgelt: 400000, bestandteile: [{ ...entwurf.bestandteile[0]!, betrag: 400000 }] } as Abrechnung;
    expect(html(mehr)).toContain("als laufender Lohn versteuert");
    const bonus = { bezeichnung: "Bonus", betrag: 100000, laufend: false, gesamtbrutto: true, lohnart: "praemie" };
    const einmalig = { ...entwurf, brutto: 400000, bestandteile: [entwurf.bestandteile[0]!, bonus] } as Abrechnung;
    expect(html(einmalig)).toContain("Bonus");
    expect(html(einmalig)).not.toContain("als laufender Lohn versteuert");
  });
});
