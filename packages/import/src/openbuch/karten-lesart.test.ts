import { describe, expect, it } from "vitest";
import { entscheideKarten, fremdbetrag, gekuerzt, type KartenAbschnitte, type KartenBuchung, type KartenLage, LESARTEN, schlageVor } from "./karten-lesart.ts";

const kauf = (id: string, genannt: number | null, teile: Partial<KartenBuchung> = {}): KartenBuchung => ({
  ...{ id, tag: "2026-07-03", name: `Händler ${id}`, genannt, richtung: -1 as const, umkehrbar: true, bewegt: null, gebuehr: 0, hinweis: "" },
  ...{ als: (betrag: number) => ({ kind: betrag > 0 ? ("refund" as const) : ("payment" as const), text: "Kartenzahlung" }) },
  ...teile,
});
const aufladung = (id: string, genannt: number) => kauf(id, genannt, { richtung: 1, umkehrbar: false });
const unbekannt = (id: string, genannt: number | null) => kauf(id, genannt, { richtung: 0, umkehrbar: false });

const ALLE: KartenLage = { lesarten: LESARTEN, vorzeichen: true, antworten: new Map() };
const entscheide = (abschnitte: Partial<KartenAbschnitte>, lage: Partial<KartenLage> = {}) => {
  const { lesarten, betraege } = entscheideKarten({ erste: [], offene: [], neue: [], unterschied: null, ...abschnitte }, { ...ALLE, ...lage });
  return { lesarten, betraege: Object.fromEntries(betraege) };
};
/** Was neu dazukam und was das Guthaben dabei tat */
const neu = (neue: KartenBuchung[], alle: number, lage: Partial<KartenLage> = {}) => entscheide({ neue, unterschied: { offene: 0, alle } }, lage);

describe("Lesart aus dem Guthaben", () => {
  it("belegt die einzige Lesart, unter der die Buchungen den Unterschied ergeben, und liest damit auch ältere", () => {
    const erste = [aufladung("load", 9_000), kauf("alt", -700), kauf("erstattung", 300)];
    expect(entscheide({ erste, neue: [kauf("a", -500)], unterschied: { offene: 0, alle: -500 } })).toEqual({
      lesarten: ["minus"],
      betraege: { a: -500, load: 9_000, alt: -700, erstattung: 300 },
    });
    expect(neu([kauf("a", 500), aufladung("b", -900)], 400)).toEqual({ lesarten: ["plus"], betraege: { a: -500, b: 900 } });
  });

  it("lässt alles warten, solange noch kein Unterschied vorliegt", () => {
    expect(entscheide({ erste: [aufladung("load", 9_000), kauf("a", -500)] })).toEqual({ lesarten: LESARTEN, betraege: {} });
  });

  it("grenzt Schritt für Schritt ein: Ohne jedes Minus entscheidet am Ende die Art", () => {
    const ohne = { vorzeichen: false };
    const erster = neu([kauf("a", 500)], -500, ohne);
    expect(erster).toEqual({ lesarten: ["plus", "art"], betraege: { a: -500 } });
    expect(neu([aufladung("b", 900)], 900, { ...ohne, lesarten: erster.lesarten })).toEqual({ lesarten: ["art"], betraege: { b: 900 } });
  });

  it("schließt aus einer Erstattung ohne Vorzeichen nicht, dass auch Käufe hereinkamen", () => {
    const ohne = { vorzeichen: false };
    expect(neu([kauf("erstattung", 500)], 500, ohne)).toEqual({ lesarten: ["minus", "art"], betraege: { erstattung: 500 } });
    // Ist die Art belegt, bleibt ein älterer Kauf offen: Er könnte auch eine Erstattung sein
    expect(entscheide({ erste: [kauf("a", 500), aufladung("b", 900)] }, { ...ohne, lesarten: ["art"] })).toEqual({
      lesarten: ["art"],
      betraege: { b: 900 },
    });
  });

  it("lässt alle Buchungen eines Abschnitts warten, wenn keine Lesart passt oder zwei sich widersprechen", () => {
    expect(neu([kauf("a", -500), kauf("b", -200)], -1_000)).toEqual({ lesarten: LESARTEN, betraege: {} });
    expect(neu([kauf("a", -500), kauf("b", 500)], 0)).toMatchObject({ betraege: {} });
    expect(neu([kauf("a", -500), kauf("x", null)], -510)).toMatchObject({ betraege: {} });
  });

  it("bucht nicht gegen eine belegte Lesart und gibt sie erst auf, wenn ihr zwei Abschnitte gleich widersprechen", () => {
    const minus = { lesarten: ["minus"] as const };
    expect(neu([aufladung("a", -500)], 500, minus)).toEqual({ lesarten: ["minus"], betraege: {} });
    const zwei = { offene: [aufladung("a", -500)], neue: [kauf("b", 300)], unterschied: { offene: 500, alle: 200 } };
    expect(entscheide(zwei, minus)).toEqual({ lesarten: ["plus"], betraege: {} });
    expect(entscheide({ offene: [...zwei.offene, ...zwei.neue], unterschied: { offene: 200, alle: 200 } }, { lesarten: ["plus"] })).toEqual({
      lesarten: ["plus"],
      betraege: { a: 500, b: -300 },
    });
    // Ohne Vorzeichen sind zwei Erstattungen nacheinander kein Widerspruch
    const erstattungen = { offene: [kauf("a", 500)], neue: [kauf("b", 300)], unterschied: { offene: 500, alle: 800 } };
    expect(entscheide(erstattungen, { lesarten: ["art"], vorzeichen: false })).toEqual({ lesarten: ["art"], betraege: {} });
    // Eine Art, die der Anbieter nicht beschreibt, sagt nichts über die übrigen
    expect(neu([unbekannt("x", -300)], 300, minus)).toEqual({ lesarten: ["minus"], betraege: {} });
    expect(neu([unbekannt("x", -300)], 300)).toEqual({ lesarten: LESARTEN, betraege: { x: 300 } });
  });

  it("prüft Wartendes und Neues erst für sich, dann zusammen", () => {
    const [offene, neue] = [[kauf("x", null)], [kauf("a", -500)]];
    expect(entscheide({ offene, neue, unterschied: { offene: -100, alle: -600 } })).toMatchObject({ betraege: { a: -500 } });
    // Das Guthaben lief der Liste voraus
    expect(entscheide({ offene: [kauf("a", -500)], neue: [kauf("b", -300)], unterschied: { offene: -800, alle: -800 } })).toMatchObject({
      betraege: { a: -500, b: -300 },
    });
    expect(entscheide({ neue: [kauf("spaet", -300)], unterschied: { offene: -300, alle: -300 } })).toMatchObject({ betraege: { spaet: -300 } });
  });
});

describe("Entscheidung eines Menschen", () => {
  const offene = [kauf("a", -500), kauf("x", null)];
  const unterschied = { offene: -510, alle: -510 };

  it("gilt erst, wenn zu jeder Buchung des Abschnitts eine vorliegt", () => {
    expect(entscheide({ offene, unterschied }, { antworten: new Map([["x", -10]]) })).toMatchObject({ betraege: {} });
    const beide = new Map([
      ["a", -500],
      ["x", -10],
    ]);
    expect(entscheide({ offene, unterschied }, { antworten: beide })).toMatchObject({ betraege: { a: -500, x: -10 } });
    const passt = (antworten: Map<string, number>) => [...entscheideKarten({ erste: [], offene, neue: [], unterschied }, { ...ALLE, antworten }).beantwortet];
    expect(passt(beide)).toEqual([
      ["a", true],
      ["x", true],
    ]);
    expect(passt(new Map([...beide, ["x", 0]]))).toEqual([
      ["a", false],
      ["x", false],
    ]);
  });

  it("steht nie über dem, was das Guthaben belegt", () => {
    const antworten = new Map([["a", 500]]);
    expect(entscheide({ offene: [kauf("a", -500)], unterschied: { offene: -500, alle: -500 } }, { antworten })).toMatchObject({ betraege: { a: -500 } });
    expect(entscheide({ erste: [kauf("a", -500)] }, { antworten, lesarten: ["minus"] })).toMatchObject({ betraege: { a: -500 } });
    expect(entscheide({ erste: [kauf("a", -500)] }, { antworten })).toMatchObject({ betraege: { a: 500 } });
  });

  it("lässt eine Buchung aus, auch wenn die Lesart inzwischen belegt ist", () => {
    expect(entscheide({ erste: [kauf("a", -500)] }, { antworten: new Map([["a", 0]]), lesarten: ["minus"] })).toMatchObject({ betraege: { a: 0 } });
  });

  it("behält bei einer Aufladung mit falschem Vorzeichen die Antwort, statt sie gegen ihre Art zu lesen", () => {
    expect(entscheide({ erste: [aufladung("a", -500)] }, { lesarten: ["minus"] })).toMatchObject({ betraege: {} });
  });
});

describe("Guthaben je Buchung", () => {
  const mit = (id: string, genannt: number | null, bewegt: number, teile: Partial<KartenBuchung> = {}) => kauf(id, genannt, { bewegt, ...teile });

  it("belegt Betrag und Richtung jeder Buchung für sich, auch gegen ihre Art, und trennt die Gebühr", () => {
    const erste = [mit("a", 500, -500), mit("b", -700, 700), mit("c", -1_000, -1_021, { gebuehr: 21 })];
    expect(entscheide({ erste })).toMatchObject({ betraege: { a: -500, b: 700, c: -1_000 } });
  });

  it("wartet, wo es nicht aufgeht, und nimmt dann die Antwort", () => {
    const neue = [mit("a", -700, -500), mit("b", -100, -100)];
    const unterschied = { offene: 0, alle: 0 };
    expect(entscheide({ neue, unterschied })).toMatchObject({ betraege: { b: -100 } });
    expect(entscheide({ offene: neue, unterschied }, { antworten: new Map([["a", -500]]) })).toMatchObject({ betraege: { a: -500, b: -100 } });
  });
});

it("schlägt die Lesart vor, unter der die meisten Arten wie beschrieben gehen, und den einen fehlenden Betrag aus dem Guthaben", () => {
  const liste = [aufladung("load", -9_000), kauf("a", 500), kauf("erstattung", -300), unbekannt("u", 70)];
  expect(Object.fromEntries(schlageVor(liste, LESARTEN, null))).toEqual({ load: 9_000, a: -500, erstattung: 300 });
  expect(Object.fromEntries(schlageVor([kauf("a", -500), kauf("x", null)], ["minus"], -510))).toEqual({ a: -500, x: -10 });
});

it("schlägt bei Gleichstand der Lesarten nur vor, wo sie dasselbe sagen", () => {
  expect(schlageVor([kauf("a", 500), kauf("erstattung", -500)], LESARTEN, 0).size).toBe(0);
  expect(Object.fromEntries(schlageVor([kauf("a", 500), kauf("b", 300)], LESARTEN, null))).toEqual({ a: -500, b: -300 });
});

it("kürzt Texte, ohne ein Emoji zu halbieren, und nennt fremde Beträge", () => {
  expect(gekuerzt(`${"a".repeat(299)}😀 Rest`, 300)).toBe(`${"a".repeat(299)}😀`);
  expect([gekuerzt("kurz", 300), fremdbetrag("EUR", 100), fremdbetrag("USD", 1_234).replace("\u00a0", " ")]).toEqual(["kurz", "", "12,34 USD"]);
});
