import { describe, expect, it } from "vitest";
import type { PostenZurWahl } from "../../server/modules/posten/index.ts";
import { belegeZuerst, formAus, leererPosten, postenEingabe, postenFehler, uebernahme } from "./eingabe.ts";
import { postenFuer, postenOption, postenWahlFuer } from "./PostenFelder.tsx";
import { alter } from "./PostenListe.tsx";

const HEUTE = "2026-12-01";
const kaution = { ...leererPosten("kautionGezahlt", HEUTE), bezeichnung: "Mietkaution" };

describe("Formular „Posten anlegen“", () => {
  it("braucht einen Namen und lesbare Beträge", () => {
    expect(postenFehler(leererPosten("durchlaufend", HEUTE)).bezeichnung).toBe("Gib dem Posten einen Namen.");
    expect(postenFehler({ ...kaution, betrag: "viel", schonOffen: true, ende: "2026-11-30" })).toMatchObject({
      betrag: "Schreib den Betrag wie 1.500,00.",
      offen: "Der Betrag fehlt.",
      ende: "Das Ende liegt vor dem Beginn.",
    });
    expect(Object.values(postenFehler(kaution)).every((f) => f === null)).toBe(true);
  });

  it("schickt Zinssatz und Laufzeit nur, wo es sie gibt", () => {
    expect(postenEingabe("x", { ...kaution, zinssatz: "4,5" })).toMatchObject({ zinssatz: null, laufzeit: "ohne", betrag: null, ende: null });
    const darlehen = {
      ...leererPosten("gesellschafterdarlehen", HEUTE),
      bezeichnung: "Darlehen",
      zinssatz: "4,5",
      betrag: "1.500,00",
      laufzeit: "ueber5" as const,
    };
    expect(postenEingabe("x", darlehen)).toMatchObject({ zinssatz: 450, laufzeit: "ueber5", betrag: 1500_00 });
  });

  it("liest einen gespeicherten Posten so zurück", () => {
    const { schuldet: _, offenAm: __, schonOffen: ___, offen: ____, ...p } = kaution;
    const f = formAus({ ...p, ende: null, betrag: 1500_00, zinssatz: 450 });
    expect([f.betrag, f.zinssatz, f.ende]).toEqual(["1.500,00", "4,5", ""]);
  });

  it("nimmt den alten Bestand mit Vorzeichen", () => {
    const alt = { ...kaution, schonOffen: true, offen: "200" };
    expect(uebernahme(kaution)).toBeNull();
    expect(uebernahme(alt)).toEqual({ datum: HEUTE, betrag: 200_00 });
    expect(uebernahme({ ...alt, schuldet: false })).toEqual({ datum: HEUTE, betrag: -200_00 });
  });
});

describe("Posten zum Bankumsatz", () => {
  const posten = (id: string, rest: Partial<PostenZurWahl>): PostenZurWahl => ({
    ...{ id, art: "kautionErhalten", bezeichnung: `Kaution ${id}`, partner: "", betrag: null, bestand: 0, ausgezahlt: 0 },
    ...rest,
  });
  const alle = [posten("a", { bestand: 300_00 }), posten("b", { bestand: 500_00 }), posten("c", { betrag: 900_00 })];
  const wahl = (amount: number, purpose = "") => postenWahlFuer(alle, { amount, purpose }).postenId;
  it("nach Verwendungszweck, Betrag, vereinbartem Betrag und dann, was ihn aufnimmt", () => {
    expect(wahl(-100_00, "Rückzahlung Kaution B")).toBe("b");
    expect(wahl(-500_00)).toBe("b");
    expect(wahl(900_00)).toBe("c");
    expect(wahl(-400_00)).toBe("b");
  });
  it("bietet eine bezahlte Reise nur an, wenn ihr Geld zurückgekommen sein kann", () => {
    const bezahlt = posten("r", { art: "reisekosten", bezeichnung: "Reisekosten RK-2026-0001", ausgezahlt: 500_00 });
    const passend = (amount: number, purpose = "") => postenFuer([bezahlt, alle[0]!], { amount, purpose }).map((p) => p.id);
    expect(passend(500_00)).toEqual(["r", "a"]);
    expect([passend(-500_00), passend(497_00), passend(600_00, "RK-2026-0001")]).toEqual([["a"], ["a"], ["a"]]);
    // Die Bank behält ihr Entgelt ein, nennt aber den Zweck
    expect(passend(497_00, "Rückgabe Reisekosten RK-2026-0001")).toEqual(["r", "a"]);
    expect(postenWahlFuer([alle[0]!, bezahlt], { amount: 500_00, purpose: "Rückgabe Reisekosten RK-2026-0001" }).postenId).toBe("r");
  });
  it("heißt nach dem, was es gibt", () => {
    expect(postenOption([])).toEqual([]);
    expect(postenOption([posten("r", { art: "reisekosten" })])[0]!.label).toBe("Reisekosten eines Mitarbeiters");
    expect(postenOption(alle)[0]!.label).toBe("Kaution, Darlehen oder anderer Posten");
  });
});

it("Alter in Tagen, Monaten und Jahren", () => {
  expect(["2026-11-30", "2026-11-01", "2026-06-01", "2023-01-01"].map((tag) => alter(tag, HEUTE))).toEqual(["1 Tag", "30 Tage", "6 Monate", "3 Jahre"]);
});

it("schlägt zum Verrechnen zuerst die Belege des Lieferanten vor", () => {
  const belege = ["Hotel Beispiel · H-1", "Maschinenbau Muster · M-77", "Werbung · W-1"].map((name) => ({ name }));
  expect(belegeZuerst(belege, "Maschinenbau Muster").map((b) => b.name)).toEqual(["Maschinenbau Muster · M-77", "Hotel Beispiel · H-1", "Werbung · W-1"]);
  expect(belegeZuerst(belege, "")).toEqual(belege);
});
