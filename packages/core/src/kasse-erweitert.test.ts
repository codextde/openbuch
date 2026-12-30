import { describe, expect, it } from "vitest";
import {
  bargeldGrenzeHinweis,
  fehlendeNummern,
  kartenZurAuszahlung,
  kassenArtPosting,
  type Tageseinnahme,
  tageseinnahmeBar,
  tageseinnahmeFehler,
  tageseinnahmeZeilen,
} from "./kasse-erweitert.ts";

/** Alle Daten sind erfunden. */
const tag = (angaben: Partial<Tageseinnahme> = {}): Tageseinnahme => ({
  datum: "2026-12-28",
  zNummer: 124,
  kasse: "",
  umsaetze: [
    { steuer: { behandlung: "regulaer", steuersatz: 1900 }, betrag: 80_000 },
    { steuer: { behandlung: "regulaer", steuersatz: 700 }, betrag: 40_000 },
  ],
  karten: [{ anbieter: "SumUp", betrag: 51_000 }],
  trinkgeld: 1_000,
  trinkgeldAusgezahlt: true,
  privatentnahme: 0,
  zurBank: 30_000,
  ...angaben,
});

describe("Tageseinnahme", () => {
  it("Umsatz je Satz hinein, Karten und Trinkgeld hinaus: In der Kasse bleibt das Bargeld", () => {
    const zeilen = tageseinnahmeZeilen(tag());
    expect(zeilen.map((z) => [z.kind, z.amount])).toEqual([
      ["einnahme", 80_000],
      ["einnahme", 40_000],
      ["trinkgeld", 1_000],
      ["karte", -51_000],
      ["trinkgeld", -1_000],
      ["einzahlung", -30_000],
    ]);
    // 1.200,00 € Umsatz, davon 500,00 € auf Karte: 700,00 € bar, abzüglich 10,00 € Trinkgeld und 300,00 € zur Bank
    expect(tageseinnahmeBar(tag())).toBe(39_000);
    expect(zeilen[3]!.text).toBe("SumUp · Tageseinnahme 28.12.2026 · Z 124");
  });

  it("nicht ausgezahltes Trinkgeld bleibt in der Kasse", () => {
    expect(tageseinnahmeBar(tag({ trinkgeldAusgezahlt: false, zurBank: 0 }))).toBe(70_000);
  });

  it("lehnt unmögliche Beträge ab", () => {
    expect(tageseinnahmeFehler(tag())).toBeNull();
    expect(tageseinnahmeFehler(tag({ umsaetze: [] }))).toMatch(/höher als der Umsatz/);
    // Ein Ruhetag mit Z-Bon: mit seiner Nummer geht er ohne Umsatz, sonst bliebe sie eine Lücke
    const ohneUmsatz = { umsaetze: [], karten: [], trinkgeld: 0, zurBank: 0 };
    expect(tageseinnahmeFehler(tag(ohneUmsatz))).toBeNull();
    expect(tageseinnahmeFehler(tag({ ...ohneUmsatz, zNummer: null }))).toMatch(/Z-Nummer/);
    expect(tageseinnahmeFehler(tag({ trinkgeld: 52_000 }))).toMatch(/Trinkgeld/);
    expect(tageseinnahmeFehler(tag({ karten: [{ anbieter: "SumUp", betrag: 121_001 }] }))).toMatch(/höher als der Umsatz/);
  });

  it("findet fehlende Z-Nummern", () => {
    expect(fehlendeNummern([124, 121, 122])).toEqual([123]);
    expect(fehlendeNummern([5, 6, 7])).toEqual([]);
    expect(fehlendeNummern([1, 1_000_000])).toEqual([2, 3, 4, 5, 6]);
  });
});

describe("Auszahlung der Kartenzahlungen", () => {
  const offene = [
    { id: "a", anbieter: "SumUp", datum: "2026-12-26", betrag: 20_000 },
    { id: "b", anbieter: "SumUp", datum: "2026-12-27", betrag: 30_000 },
    { id: "c", anbieter: "Nexi", datum: "2026-12-27", betrag: 30_000 },
    { id: "d", anbieter: "SumUp", datum: "2026-12-28", betrag: 15_000 },
  ];
  const eingang = (amount: number, counterpartyName = "Sum Up Payments Ltd", bookingDate = "2026-12-29") => ({
    amount,
    bookingDate,
    counterpartyName,
    purpose: "",
  });

  it("mehrere Tage eines Anbieters mit üblicher Gebühr", () => {
    expect(kartenZurAuszahlung(eingang(49_305), offene)?.map((o) => o.id)).toEqual(["a", "b"]);
    expect(kartenZurAuszahlung(eingang(14_800), offene)?.map((o) => o.id)).toEqual(["d"]);
    expect(kartenZurAuszahlung(eingang(29_800, "Nexi Germany"), offene)?.map((o) => o.id)).toEqual(["c"]);
  });

  it("nicht ohne den Namen, nicht über dem Umsatz, nicht für spätere Tage", () => {
    expect(kartenZurAuszahlung(eingang(49_305, "Unbekannt"), offene)).toBeNull();
    expect(kartenZurAuszahlung(eingang(70_000), offene)).toBeNull();
    expect(kartenZurAuszahlung(eingang(14_800, "SumUp", "2026-12-27"), offene)).toBeNull();
  });
});

it("bucht die weiteren Arten in beiden Kontenrahmen", () => {
  const konten = (kind: Parameters<typeof kassenArtPosting>[0], amount: number, kr: "SKR03" | "SKR04") =>
    kassenArtPosting(kind, amount, kr).map((l) => [l.account, l.debit - l.credit]);
  expect(konten("eroeffnung", 5_000, "SKR03")).toEqual([
    ["1000", 5_000],
    ["9000", -5_000],
  ]);
  expect(konten("karte", -5_000, "SKR04")).toEqual([
    ["1600", -5_000],
    ["1460", 5_000],
  ]);
  expect(konten("trinkgeld", 5_000, "SKR03")).toEqual([
    ["1000", 5_000],
    ["1590", -5_000],
  ]);
});

it("nennt die Obergrenze für Barzahlungen erst über 10.000 €", () => {
  expect(bargeldGrenzeHinweis(1_000_000, "2027-08-01")).toBeNull();
  expect(bargeldGrenzeHinweis(1_000_001, "2027-07-10")).toMatch(/nicht mehr bar/);
  expect(bargeldGrenzeHinweis(-1_000_001, "2027-07-09")).toMatch(/Ab dem 10\. Juli 2027/);
  // § 4 Abs. 5 Satz 1 Nr. 14 EStG nur bei Ausgaben und erst für Zahlungen nach dem 9. Juli 2027
  expect(bargeldGrenzeHinweis(-1_000_001, "2027-07-10", true)).toMatch(/mindert den Gewinn nicht .*„Barzahlung über 10\.000 € \(nicht abziehbar\)“/);
  expect(bargeldGrenzeHinweis(1_000_001, "2027-07-10")).not.toMatch(/mindert den Gewinn/);
  expect(bargeldGrenzeHinweis(-1_000_001, "2027-07-09", true)).not.toMatch(/mindert den Gewinn/);
});
