import { describe, expect, it } from "vitest";
import type { Kontenrahmen } from "../kontenplan.ts";
import type { PostingLine } from "../posting.ts";
import {
  belegUeberKontoPosting,
  FREIE_ARTEN,
  type PostenArt,
  postenArtenFuer,
  postenBankPosting,
  postenBewegungFehler,
  postenOffen,
  postenKassePosting,
  postenKonto,
  postenZinsen,
  vorgaengeFuer,
  vorgangBetrag,
  vorgangPosting,
} from "./posten.ts";

const satz = (zeilen: readonly PostingLine[]) => Object.fromEntries(zeilen.map((z) => [z.account, z.debit - z.credit]));
const posten = (art: PostenArt, laufzeit: "ohne" | "bis1" | "bis5" | "ueber5" = "ohne") => ({ art, laufzeit });

describe("Konten der sonstigen Posten", () => {
  it.each<[PostenArt, string, string]>([
    ["kautionErhalten", "1732", "3550"],
    ["kautionGezahlt", "1525", "1350"],
    ["durchlaufend", "1592", "1374"],
    ["darlehenGegeben", "1550", "1360"],
    ["gesellschafterforderung", "1381", "1307"],
    ["anzahlung", "1510", "1180"],
    ["stilleBeteiligung", "0760", "3520"],
    ["reisekosten", "1755", "3790"],
    ["rueckforderung", "1500", "1300"],
  ])("%s: %s und %s", (art, skr03, skr04) => {
    expect((["SKR03", "SKR04"] as Kontenrahmen[]).map((kr) => postenKonto(posten(art), kr))).toEqual([skr03, skr04]);
  });

  it("Darlehen vom Gesellschafter nach Restlaufzeit", () => {
    expect((["bis1", "bis5", "ueber5"] as const).map((l) => postenKonto(posten("gesellschafterdarlehen", l), "SKR04"))).toEqual(["3511", "3514", "3517"]);
  });
});

describe("Arten je Rechtsform", () => {
  it("Einzelunternehmen mit EÜR: weder Gesellschafter noch Anzahlung", () => {
    expect(postenArtenFuer("einzelunternehmen", false)).toEqual(["kautionErhalten", "kautionGezahlt", "durchlaufend", "darlehenGegeben", "rueckforderung"]);
  });
  it("mit Bilanz kommt die Anzahlung dazu, bei der GmbH alles", () => {
    expect(postenArtenFuer("einzelunternehmen", true)).toEqual(expect.arrayContaining(["anzahlung", "stilleBeteiligung"]));
    expect(postenArtenFuer("gmbh", true)).toEqual(FREIE_ARTEN);
    // KG und eG: Einlagen und Kapital stehen je Gesellschafter oder Mitglied auf eigenen Konten, die Konten der GmbH gelten dort nicht
    for (const form of ["kg", "eg", "ltd"] as const) expect(postenArtenFuer(form, true)).toEqual(postenArtenFuer("ek", true));
  });
  it("Zinsen schreibt nur zu, wer bilanziert", () => {
    expect(vorgaengeFuer("darlehenGegeben", false)).toEqual([]);
    expect(vorgaengeFuer("darlehenGegeben", true)).toEqual(["zinsen"]);
    expect(vorgaengeFuer("kautionErhalten", false)).toEqual(["einbehalt"]);
  });
});

describe("Buchungssätze", () => {
  it.each([
    ["SKR03", "0760", "2493", "1200"],
    ["SKR04", "3520", "7399", "1800"],
  ] as const)("stiller Gesellschafter in %s: Einlage ist Schuld, der Gewinnanteil Aufwand", (kr, einlage, anteil, bank) => {
    expect(satz(postenBankPosting(posten("stilleBeteiligung"), 20_000_00, kr))).toEqual({ [bank]: 20_000_00, [einlage]: -20_000_00 });
    expect(satz(vorgangPosting(posten("stilleBeteiligung"), { vorgang: "zinsen", betrag: 1000_00 }, kr))).toEqual({ [einlage]: -1000_00, [anteil]: 1000_00 });
    expect(satz(postenBankPosting(posten("stilleBeteiligung"), -500_00, kr, "zins"))).toEqual({ [bank]: -500_00, [anteil]: 500_00 });
    expect(postenBewegungFehler("stilleBeteiligung", "zins", 1_00, 0)).toBe("Gewinnanteil geht hier als Ausgang ab.");
  });

  it("Kaution kommt auf die Bank und geht zurück", () => {
    expect(satz(postenBankPosting(posten("kautionErhalten"), 1500_00, "SKR03"))).toEqual({ "1200": 1500_00, "1732": -1500_00 });
    expect(satz(postenKassePosting(posten("kautionErhalten"), -500_00, "SKR04"))).toEqual({ "1600": -500_00, "3550": 500_00 });
  });
  it("Zinsen am Gesellschafterdarlehen sind Aufwand, am gegebenen Darlehen Ertrag", () => {
    expect(satz(postenBankPosting(posten("gesellschafterdarlehen"), -40_00, "SKR04", "zins"))).toEqual({ "1800": -40_00, "7316": 40_00 });
    expect(satz(postenBankPosting(posten("darlehenGegeben"), 40_00, "SKR04", "zins"))).toEqual({ "1800": 40_00, "7100": -40_00 });
  });
  it("vom Mieter einbehalten: Schadenersatz ohne Umsatzsteuer", () => {
    const angabe = { vorgang: "einbehalt", betrag: 200_00 } as const;
    expect(satz(vorgangPosting(posten("kautionErhalten"), angabe, "SKR04"))).toEqual({ "3550": 200_00, "4970": -200_00 });
    expect(vorgangBetrag(posten("kautionErhalten"), angabe)).toBe(-200_00);
  });
  it("vom Vermieter einbehalten: Aufwand der gewählten Kategorie", () => {
    const angabe = { vorgang: "einbehalt", betrag: 200_00, kategorie: "miete" } as const;
    expect(satz(vorgangPosting(posten("kautionGezahlt"), angabe, "SKR04"))).toEqual({ "1350": -200_00, "6310": 200_00 });
    expect(vorgangBetrag(posten("kautionGezahlt"), angabe)).toBe(200_00);
  });
  it("zugeschriebene Zinsen erhöhen Schuld und Forderung", () => {
    const angabe = { vorgang: "zinsen", betrag: 30_00 } as const;
    expect(satz(vorgangPosting(posten("gesellschafterdarlehen", "ueber5"), angabe, "SKR03"))).toEqual({ "0750": -30_00, "2114": 30_00 });
    expect(satz(vorgangPosting(posten("gesellschafterforderung"), angabe, "SKR03"))).toEqual({ "1381": 30_00, "2650": -30_00 });
  });
  it("Beleg, den der Gesellschafter gleich bezahlt hat", () => {
    expect(satz(belegUeberKontoPosting("3514", 119_00, "SKR04"))).toEqual({ "3300": 119_00, "3514": -119_00 });
  });
});

describe("Was auf den Posten passt", () => {
  it("mehr zurück als offen geht nicht", () => {
    expect(postenBewegungFehler("kautionErhalten", "kapital", -100_00, 50_00)).toBe("Offen sind 50,00\u00a0€.");
    expect(postenBewegungFehler("kautionErhalten", "kapital", -100_00, 0)).toBe("Es ist nichts mehr offen.");
    expect(postenBewegungFehler("kautionErhalten", "kapital", -50_00, 50_00)).toBeNull();
    expect(postenBewegungFehler("kautionGezahlt", "kapital", 60_00, -50_00)).toBe("Offen sind 50,00\u00a0€.");
  });
  it("ein überzahlter Posten ist nicht offen, auch wenn der Betrag passen würde", () => {
    expect(postenBewegungFehler("kautionErhalten", "kapital", -30_00, -50_00)).toBe("Es ist nichts mehr offen.");
    expect(postenBewegungFehler("kautionGezahlt", "kapital", 30_00, 50_00)).toBe("Es ist nichts mehr offen.");
    expect([postenOffen("kautionErhalten", 50_00), postenOffen("kautionErhalten", -50_00), postenOffen("durchlaufend", -50_00)]).toEqual([50_00, 0, 50_00]);
  });
  it("Reisekosten kommen höchstens so weit zurück, wie sie ausgezahlt sind", () => {
    expect(postenBewegungFehler("reisekosten", "kapital", 500_00, 0, 500_00)).toBeNull();
    expect(postenBewegungFehler("reisekosten", "kapital", 500_01, 0, 500_00)).toBe("Ausgezahlt sind nur 500,00\u00a0€.");
    expect(postenBewegungFehler("reisekosten", "kapital", 1, 500_00)).toContain("noch nichts ausgezahlt");
    expect(postenBewegungFehler("reisekosten", "kapital", -1, 0, 500_00)).toBe("Es ist nichts mehr offen.");
  });
  it("durchlaufende Posten gehen in beide Richtungen", () => {
    expect(postenBewegungFehler("durchlaufend", "kapital", -100_00, 0)).toBeNull();
    expect(postenBewegungFehler("durchlaufend", "kapital", 100_00, 0)).toBeNull();
  });
  it("Zinsen nur bei Darlehen und in ihrer Richtung", () => {
    expect(postenBewegungFehler("kautionErhalten", "zins", -1, 1)).toBe("Zinsen gibt es nur bei Darlehen.");
    expect(postenBewegungFehler("gesellschafterdarlehen", "zins", -10_00, 0)).toBeNull();
    expect(postenBewegungFehler("gesellschafterdarlehen", "zins", 10_00, 0)).toBe("Zinsen gehen hier als Ausgang ab.");
    expect(postenBewegungFehler("darlehenGegeben", "zins", 10_00, 0)).toBeNull();
  });
});

describe("Zinsvorschlag", () => {
  const darlehen = [{ datum: "2026-01-01", betrag: 10_000_00 }];
  it("ein volles Jahr nach der Auszahlung", () => {
    expect(postenZinsen(darlehen, 500, "2026-01-02", "2027-01-01")).toBe(500_00);
  });
  it("der Tag der Auszahlung zählt nicht, der Tag der Rückzahlung zählt", () => {
    expect(postenZinsen(darlehen, 365, "2026-01-01", "2026-01-01")).toBe(0);
    const zurueck = [...darlehen, { datum: "2026-01-11", betrag: -10_000_00 }];
    // 10 Tage, je Tag 10.000 € × 3,65 % / 365 = 1 €
    expect(postenZinsen(zurueck, 365, "2026-01-01", "2026-12-31")).toBe(10_00);
  });
  it("auch auf eine Forderung immer positiv", () => {
    expect(postenZinsen([{ datum: "2026-01-01", betrag: -3650_00 }], 1000, "2026-01-02", "2026-01-11")).toBe(10_00);
  });
});
