import { describe, expect, it } from "vitest";
import { lohnbueroSummen, lohnbueroUst } from "./buchung.ts";
import { lohnbueroArtVonKonto, lohnbueroAusImport, lohnbueroVorschlag, type LohnbueroPosten } from "./import.ts";

const p = (konto: string, saldo: number, bezeichnung: string | null = null): LohnbueroPosten => ({ schluessel: konto, konto, saldo, bezeichnung });
const text = (bezeichnung: string, saldo: number): LohnbueroPosten => ({ schluessel: bezeichnung, konto: null, bezeichnung, saldo });

describe("Zeilen der Lohnbuchung aus einer Datei", () => {
  it("ordnet die Konten beider Kontenrahmen zu", () => {
    expect(["4120", "4110", "4130", "1740", "1741", "1742", "8611"].map((k) => lohnbueroArtVonKonto("SKR03", k))).toEqual([
      "gehaelter",
      "loehne",
      "sozial",
      "netto",
      "lohnsteuer",
      "sozialversicherung",
      "sachbezugKfz",
    ]);
    expect(["6020", "6000", "3759", "4940", "4711"].map((k) => lohnbueroArtVonKonto("SKR04", k))).toEqual([
      "gehaelter",
      "gehaelter",
      "sozialversicherung",
      "sachbezugFrei",
      null,
    ]);
  });

  it("rechnet die Umsatzsteuer der Datei in den Bruttobetrag des Sachbezugs", () => {
    const { zeilen, offen, hinweise } = lohnbueroAusImport([p("6020", 408_000), p("4947", -48_739), p("3806", -9_261), p("3720", -350_000)], {}, "SKR04");
    expect(zeilen.map((z) => [z.art, z.betrag, z.ustBrutto])).toEqual([
      ["gehaelter", 408_000, undefined],
      ["netto", 350_000, undefined],
      ["sachbezugKfz", 58_000, undefined],
    ]);
    expect(lohnbueroSummen(zeilen).differenz).toBe(0);
    expect(offen).toEqual([]);
    expect(hinweise).toEqual([]);
  });

  it("merkt sich bei einem Elektrofahrzeug den Bruttowert der höheren Umsatzsteuer", () => {
    // 1 % vom viertelten Listenpreis = 100 €, Umsatzsteuer aus 400 € = 63,87 €
    const { zeilen } = lohnbueroAusImport([p("6020", 10_000), p("4947", -3_613), p("3806", -6_387)], {}, "SKR04");
    expect(zeilen[1]).toMatchObject({ art: "sachbezugKfz", betrag: 10_000, ustBrutto: 40_003 });
    expect(lohnbueroUst(zeilen[1]!)).toBe(6_387);
  });

  it("teilt die Umsatzsteuer auf mehrere Sachbezüge auf", () => {
    const { zeilen } = lohnbueroAusImport([p("8611", -10_000), p("8595", -5_000), p("1776", -2_850)], {}, "SKR03");
    expect(zeilen.map((z) => [z.art, z.betrag, z.ustBrutto])).toEqual([
      ["sachbezugKfz", 11_900, undefined],
      ["sachbezugWaren19", 5_950, undefined],
    ]);
  });

  it("nennt Umsatzsteuer ohne Sachbezug und Konten ohne Zeilenart", () => {
    const ergebnis = lohnbueroAusImport([p("4711", 100), p("3806", -1_900)], {}, "SKR04");
    expect(ergebnis.offen.map((o) => o.schluessel)).toEqual(["4711"]);
    expect(ergebnis.hinweise[0]).toContain("19 % Umsatzsteuer");
    expect(lohnbueroAusImport([p("4711", 100)], { "4711": "reisekosten" }, "SKR04").zeilen).toMatchObject([{ art: "reisekosten", betrag: 100 }]);
    expect(lohnbueroAusImport([p("4711", 100)], { "4711": "weglassen" }, "SKR04")).toMatchObject({ zeilen: [], offen: [] });
  });

  it.each([
    ["Gehälter", 1, "gehaelter"],
    ["Löhne", 1, "loehne"],
    ["Gehalt Geschäftsführer (Gesellschafter)", 1, "ggf"],
    ["Löhne Minijob", 1, "minijob"],
    ["Pauschsteuer Minijob", 1, "pauschsteuerMinijob"],
    ["Abgaben Minijob", -1, "sozialversicherung"],
    ["Gesetzliche soziale Aufwendungen", 1, "sozial"],
    ["AG-Anteil Sozialversicherung", 1, "sozial"],
    ["Krankenkasse AOK Nordost", -1, "sozialversicherung"],
    ["Verb. Lohn- und Kirchensteuer", -1, "lohnsteuer"],
    ["Verbindlichkeiten aus Lohn und Gehalt", -1, "netto"],
    ["Auszahlung", -1, "netto"],
    ["Vermögensbildung", -1, "vermoegensbildung"],
    ["AG-Zuschuss VWL", 1, "vwlZuschuss"],
    ["Verrechnete Sachbezüge Kfz", -1, "sachbezugKfz"],
    ["Pfändung", -1, "einbehalt"],
    ["Erstattung Krankenkasse U1", -1, "aagErstattung"],
    ["Erstattung Krankenkasse U1", 1, "aagForderung"],
    ["Umlage U1", 1, "sozial"],
    ["U2-Umlage", -1, "sozialversicherung"],
    ["U1 Arbeitgeber", 1, "sozial"],
    ["Insolvenzgeldumlage", 1, "sozial"],
    ["Umlagen Minijob", 1, "minijobSozial"],
    ["Gesamtsozialversicherungsbeitrag", -1, "sozialversicherung"],
    ["Rundung", 1, null],
  ] as const)("erkennt „%s“", (bezeichnung, saldo, art) => {
    expect(lohnbueroVorschlag(text(bezeichnung, saldo), "SKR04")).toBe(art);
  });

  it("nimmt die gemerkte Zuordnung vor dem Vorschlag", () => {
    expect(lohnbueroVorschlag(p("4120", 1), "SKR03", { "4120": "ggf" })).toBe("ggf");
  });
});
