import { describe, expect, it } from "vitest";
import { fremdbetrag, gekuerzt, kartenFrage, type KartenBuchung, lesartBelegt, moeglicheLesarten, wirkung } from "./karten-lesart.ts";

const buchung = (id: string, genannt: number | null, teile: Partial<KartenBuchung> = {}): KartenBuchung => ({
  ...{ id, tag: "2026-07-03", name: `Händler ${id}`, art: `KAUF ${genannt! < 0 ? "mit" : "ohne"} Minus`, genannt, richtung: -1 as const, umkehrbar: true },
  ...{
    bezeichnung: "Kartenzahlung",
    als: (betrag: number) => ({ kind: betrag > 0 ? ("refund" as const) : ("payment" as const), text: betrag > 0 ? "erstattet" : "Kartenzahlung" }),
  },
  ...teile,
});
const aufladung = (id: string, genannt: number, teile: Partial<KartenBuchung> = {}) =>
  buchung(id, genannt, { richtung: 1, umkehrbar: false, art: "AUFLADUNG", ...teile });
const gebuehr = (id: string, genannt: number) => buchung(id, genannt, { umkehrbar: false, art: "GEBUEHR" });

describe("Lesart der Beträge", () => {
  it("gibt dem Betrag nur die Richtung, die Art und Vorzeichen zulassen", () => {
    expect([wirkung(buchung("a", -100), "minus"), wirkung(buchung("a", -100), "plus"), wirkung(buchung("a", -100), "ohne")]).toEqual([-100, 100, null]);
    expect([wirkung(aufladung("a", 100), "minus"), wirkung(aufladung("a", 100), "plus"), wirkung(aufladung("a", 100), "ohne")]).toEqual([100, null, 100]);
    expect([wirkung(buchung("a", 100), "ohne"), wirkung(buchung("a", 100, { richtung: 0 }), "ohne"), wirkung(buchung("a", null), "minus")]).toEqual([
      -100,
      null,
      null,
    ]);
  });

  it("hält eine Lesart erst für belegt, wenn die Arten jede andere ausschließen", () => {
    expect([lesartBelegt([aufladung("a", 100), buchung("b", -50)], "minus"), lesartBelegt([aufladung("a", 100), buchung("b", 50)], "minus")]).toEqual([
      true,
      false,
    ]);
    expect(lesartBelegt([aufladung("a", -100), buchung("b", 50)], "plus")).toBe(true);
    expect(lesartBelegt([aufladung("a", 100), gebuehr("b", 50)], "ohne")).toBe(true);
    // Nur Käufe sagen nichts, und eine Aufladung mit falschem Vorzeichen belegt das Gegenteil nicht allein
    expect(lesartBelegt([buchung("b", -50)], "minus")).toBe(false);
    expect(lesartBelegt([aufladung("a", 100), aufladung("c", -100), buchung("b", -50)], "minus")).toBe(false);
  });

  it("nennt ohne jedes Minus auch die Möglichkeit, dass keiner der Beträge eines trägt", () => {
    expect(moeglicheLesarten([buchung("a", 50)])).toEqual(["plus", "ohne", "minus"]);
    expect(moeglicheLesarten([buchung("a", 50), buchung("b", -10)])).toEqual(["minus", "plus"]);
    expect(moeglicheLesarten([aufladung("a", 100), buchung("b", 50)])).toEqual(["ohne", "minus", "plus"]);
  });
});

describe("Frage nach der Richtung", () => {
  it("wählt nichts vor, wenn nur Buchungen dabei sind, die in beide Richtungen gehen", () => {
    const frage = kartenFrage([buchung("erstattung", 1_000)])!;
    expect([frage.vorausgewaehlt, frage.belegt, frage.antworten.map((a) => [a.lesart, a.zeilen[0]!.betrag])]).toEqual([
      false,
      null,
      [
        ["plus", -1_000],
        ["ohne", -1_000],
        ["minus", 1_000],
      ],
    ]);
  });

  it("zeigt die Aufladung auch, wenn sie älter ist als die neuesten 30 Käufe, und legt die belegte Antwort nahe", () => {
    const kaeufe = Array.from({ length: 40 }, (_, i) => buchung(`k${i}`, -100 - i));
    const frage = kartenFrage([...kaeufe, aufladung("load", 9_000, { tag: "2026-06-01" })])!;
    expect(frage).toMatchObject({ vorausgewaehlt: true, belegt: "minus" });
    expect(frage.antworten.map((a) => [a.lesart, a.dagegen])).toEqual([
      ["minus", 0],
      ["plus", 1],
    ]);
    expect(frage.antworten[0]!.zeilen).toHaveLength(30);
    expect(frage.antworten[0]!.zeilen.at(-1)).toMatchObject({ id: "load", betrag: 9_000 });
  });

  it("fragt ohne Vorzeichen nach jeder Buchung, außer nach denen, die das Guthaben prüft", () => {
    const kaeufe = Array.from({ length: 40 }, (_, i) => buchung(`k${i}`, 100 + i));
    const frage = kartenFrage([...kaeufe, aufladung("load", 9_000)], { anlass: "Neu.", nur: ["minus", "ohne"] }, new Set(["k0"]))!;
    expect([frage.anlass, frage.antworten.map((a) => a.lesart)]).toEqual(["Neu.", ["ohne", "minus"]]);
    const { zeilen, danachOffen } = frage.antworten[0]!;
    expect([zeilen.filter((z) => z.einzeln).length, zeilen.some((z) => z.id === "k0"), danachOffen]).toEqual([39, false, 1]);
  });

  it("merkt sich bei einer Art ohne beschriebene Richtung die Antwort zur Art", () => {
    const frage = kartenFrage([buchung("a", -100), buchung("b", -70, { richtung: 0, umkehrbar: false, art: "RECHNUNG mit Minus" })])!;
    expect(frage.antworten[0]!.zeilen.map((z) => z.art)).toEqual([undefined, "RECHNUNG mit Minus"]);
  });

  it("fragt nichts ohne lesbaren Betrag und Tag", () => {
    expect([kartenFrage([]), kartenFrage([buchung("a", null), buchung("b", 5, { tag: null })])]).toEqual([null, null]);
  });
});

it("kürzt Texte, ohne ein Emoji zu halbieren, und nennt fremde Beträge", () => {
  expect(gekuerzt(`${"a".repeat(299)}😀 Rest`, 300)).toBe(`${"a".repeat(299)}😀`);
  expect([gekuerzt("kurz", 300), fremdbetrag("EUR", 100), fremdbetrag("USD", 1_234).replace("\u00a0", " ")]).toEqual(["kurz", "", "12,34 USD"]);
});
