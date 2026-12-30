import { MAHNPLAN_AUS, type Mahnplan } from "@haben/core";
import { describe, expect, it } from "vitest";
import { automatikText, istAutomatisch, ohneFehlerInAusgeschalteten, planAusTexten, planFehler, planKurz, planTexte } from "./mahnplan-form.ts";

const plan: Mahnplan = {
  verzug: "vereinbart",
  stufen: {
    "1": { modus: "automatisch", tage: null, frist: 10, gebuehr: null, zinsen: false, pauschale: false },
    "2": { modus: "vorbereiten", tage: 7, frist: null, gebuehr: 350, zinsen: true, pauschale: true },
    "3": { modus: "vorbereiten", tage: 14, frist: 7, gebuehr: 0, zinsen: true, pauschale: false },
  },
};

describe("Mahnplan im Formular", () => {
  it("kommt unverändert zurück; leere Felder bleiben die Vorgabe, eine Gebühr von 0 nicht", () => {
    expect(planAusTexten(planTexte(plan))).toEqual(plan);
    expect(planTexte(plan).stufen["2"]).toMatchObject({ tage: "7", frist: "", gebuehr: "3,50" });
    expect(planAusTexten(planTexte(null))).toEqual(MAHNPLAN_AUS);
  });

  it("meldet Unlesbares am Feld, in einer ausgeschalteten Stufe nicht", () => {
    const texte = planTexte(plan);
    const falsch = { ...texte, stufen: { ...texte.stufen, "2": { ...texte.stufen["2"], tage: "bald", gebuehr: "viel" } } };
    expect(Object.entries(planFehler(falsch)).flatMap(([feld, fehler]) => (fehler ? [feld] : []))).toEqual(["mahnplan-tage-2", "mahnplan-gebuehr-2"]);
    const aus = { ...falsch, stufen: { ...falsch.stufen, "2": { ...falsch.stufen["2"], modus: "aus" as const } } };
    expect(Object.values(planFehler(aus)).filter(Boolean)).toEqual([]);
    expect(planAusTexten(ohneFehlerInAusgeschalteten(aus)).stufen["2"]).toMatchObject({ modus: "aus", tage: null, gebuehr: null });
  });

  it("fasst zusammen, was von selbst geht und was wartet", () => {
    expect(planKurz(plan)).toBe("1. Mahnung und Letzte Mahnung zur Freigabe, Zahlungserinnerung automatisch");
    expect(planKurz(MAHNPLAN_AUS)).toBe("keine Stufe im Mahnlauf");
  });

  it("sagt vor dem Speichern, wie viele E-Mails von selbst hinausgingen", () => {
    expect(istAutomatisch(plan)).toBe(true);
    expect(istAutomatisch({ ...plan, stufen: { ...plan.stufen, "1": plan.stufen["2"] } })).toBe(false);
    expect(automatikText({ mails: 1, kunden: 1, jeLauf: 25 })).toBe("Mit diesem Plan geht von selbst eine E-Mail an einen Kunden hinaus.");
    expect(automatikText({ mails: 40, kunden: 38, jeLauf: 25 })).toMatch(/40 E-Mails an 38 Kunden hinaus, höchstens 25 je Stunde\.$/);
  });
});
