import { describe, expect, it } from "vitest";
import { abschluss } from "../hgb-abschluss.ts";
import { ergebnisZiele, GESETZLICHE_VERTEILUNG, type Verteilungsregel, verteileErgebnis, verteilungsbuchung } from "./gewinnverteilung.ts";
import { kapitalausweis } from "./kapitalausweis.ts";

const zwei = [
  { partner: 1, gewicht: 60, zinskapital: 10_000_00 },
  { partner: 2, gewicht: 40, zinskapital: 50_000_00 },
];
const vertrag: Verteilungsregel = { ...GESETZLICHE_VERTEILUNG, zins: 400 };
const gesamt = (anteile: { gesamt: number }[]) => anteile.map((a) => a.gesamt);

describe("Ergebnisverteilung", () => {
  it("verteilt ohne Vertrag nach dem Schlüssel, Restcent nach dem größten Rest", () => {
    expect(gesamt(verteileErgebnis(100_01, zwei, [], GESETZLICHE_VERTEILUNG))).toEqual([60_01, 40_00]);
    expect(gesamt(verteileErgebnis(-100_01, zwei, [], GESETZLICHE_VERTEILUNG))).toEqual([-60_01, -40_00]);
  });

  it("Zinsen, dann feste Beträge, der Rest nach Anteil", () => {
    const [a, b] = verteileErgebnis(30_000_00, zwei, [{ partner: 1, art: "taetigkeit", betrag: 12_000_00 }], vertrag);
    // 4 % auf 10.000 und 50.000 = 400 und 2.000; Rest 15.600
    expect(a).toEqual({ partner: 1, arten: { verzinsung: 400_00, taetigkeit: 12_000_00, rest: 9_360_00 }, gesamt: 21_760_00 });
    expect(b).toEqual({ partner: 2, arten: { verzinsung: 2_000_00, rest: 6_240_00 }, gesamt: 8_240_00 });
  });

  it("kürzt Zinsen und feste Beträge auf den Gewinn; im Verlustjahr entfallen sie", () => {
    expect(verteileErgebnis(1_200_00, zwei, [{ partner: 1, art: "haftung", betrag: 500_00 }], vertrag)).toEqual([
      { partner: 1, arten: { verzinsung: 200_00 }, gesamt: 200_00 },
      { partner: 2, arten: { verzinsung: 1_000_00 }, gesamt: 1_000_00 },
    ]);
    expect(gesamt(verteileErgebnis(-1_000_00, zwei, [{ partner: 1, art: "haftung", betrag: 500_00 }], vertrag))).toEqual([-600_00, -400_00]);
  });

  it("gewährt sie laut Vertrag auch im Verlustjahr; alle tragen den höheren Rest", () => {
    const immer = { ...vertrag, nurAusGewinn: false };
    const anteile = verteileErgebnis(-1_000_00, zwei, [{ partner: 1, art: "haftung", betrag: 600_00 }], immer);
    // Rest −1.000 − 2.400 − 600 = −4.000
    expect(gesamt(anteile)).toEqual([400_00 + 600_00 - 2_400_00, 2_000_00 - 1_600_00]);
    expect(gesamt(anteile).reduce((s, b) => s + b, 0)).toBe(-1_000_00);
  });

  it("füllt beim Kommanditisten erst das Verlustkonto auf (§ 169 Abs. 1 HGB)", () => {
    expect(ergebnisZiele("teilhafter", -500, 0, GESETZLICHE_VERTEILUNG)).toEqual({ verlust: -500 });
    expect(ergebnisZiele("teilhafter", 800, 500, GESETZLICHE_VERTEILUNG)).toEqual({ verlust: 500, variabel: 300 });
    expect(ergebnisZiele("teilhafter", 400, 500, GESETZLICHE_VERTEILUNG)).toEqual({ verlust: 400 });
    expect(ergebnisZiele("vollhafter", -500, 0, GESETZLICHE_VERTEILUNG)).toEqual({ variabel: -500 });
    expect(ergebnisZiele("vollhafter", -500, 0, { ...GESETZLICHE_VERTEILUNG, verlustkonto: true })).toEqual({ verlust: -500 });
    expect(ergebnisZiele("teilhafter", 300, 0, { ...GESETZLICHE_VERTEILUNG, gewinnTeilhafter: "darlehen" })).toEqual({ darlehen: 300 });
  });

  it("bucht Ergebnisverwendung an Anteil für Konto, ausgeglichen in beiden Kontenrahmen", () => {
    const anteil = { partner: 2, arten: { verzinsung: 200, rest: 600 }, gesamt: 800 };
    expect(verteilungsbuchung("SKR03", "teilhafter", anteil, { verlust: 500, variabel: 300 })).toEqual([
      { account: "9750", debit: 200, credit: 0, taxCode: null },
      { account: "9790", debit: 600, credit: 0, taxCode: null },
      { account: "9510", debit: 0, credit: 500, taxCode: null },
      { account: "9142", debit: 0, credit: 300, taxCode: null },
    ]);
    expect(verteilungsbuchung("SKR04", "vollhafter", { partner: 1, arten: { rest: -700 }, gesamt: -700 }, { verlust: -700 })).toEqual([
      { account: "9690", debit: 0, credit: 700, taxCode: null },
      { account: "9580", debit: 700, credit: 0, taxCode: null },
    ]);
  });
});

describe("Eigenkapital in der Bilanz (§ 264c Abs. 2 HGB)", () => {
  it("zeigt negative Kapitalanteile auf der Aktivseite und gliedert das Eigenkapital", () => {
    // Bank 500, Verlust 1.500 verteilt: Komplementär +200, Kommanditist −700 (Kapital 1.000 − 1.700)
    const salden = [
      { account: "1200", saldo: -500_00 },
      { account: "0880", saldo: -500_00 },
      { account: "9580", saldo: 300_00 },
      { account: "9690", saldo: -300_00 },
      { account: "0900", saldo: -500_00 },
      { account: "9510", saldo: 1_200_00 },
      { account: "9790", saldo: -1_200_00 },
      { account: "4980", saldo: 1_500_00 },
    ];
    const report = abschluss("SKR03", salden);
    expect(report.nichtZugeordnet).toEqual([]);
    const a = kapitalausweis("SKR03", report, [
      { rolle: "vollhafter", betrag: 200_00, verrechnung: 0 },
      { rolle: "teilhafter", betrag: -700_00, verrechnung: 0 },
    ]);
    expect(a.fehlbetraege).toEqual([
      { rolle: "teilhafter", label: "Nicht durch Vermögenseinlagen gedeckter Verlustanteil der Kommanditisten", betrag: 700_00 },
    ]);
    expect(a.report.bilanz["passiva.A"]).toBe(200_00);
    expect(a.report.aktiva).toBe(a.report.passiva);
    expect(a.kapital).toEqual({ anteile: { vollhafter: 200_00, teilhafter: 0 }, ruecklagen: 0, vortrag: 0, ergebnis: 0 });
    expect(a.vermerke.map((v) => v.label)).toEqual(["Kapitalanteile persönlich haftender Gesellschafter"]);
  });

  it("weist Verrechnungskonten je Person aus, auch auf demselben Konto (§ 246 Abs. 2 HGB)", () => {
    // Guthaben 900 und 300 überzogen auf 0920; die Entnahme 200 auf 1900 gehört zum Guthaben
    const report = abschluss("SKR03", [
      { account: "1200", saldo: 400_00 },
      { account: "0920", saldo: -800_00 },
      { account: "1900", saldo: 200_00 },
      { account: "0900", saldo: 200_00 },
    ]);
    expect(report.bilanz).toMatchObject({ "aktiva.B": 600_00, "passiva.C": 800_00 });
    const a = kapitalausweis("SKR03", report, [
      { rolle: "teilhafter", betrag: -200_00, verrechnung: 900_00 },
      { rolle: "teilhafter", betrag: 0, verrechnung: -300_00 },
    ]);
    expect(a.report.bilanz).toMatchObject({ "aktiva.B": 700_00, "passiva.C": 900_00 });
    // 0920 mit seinen Entnahmen steht bei 600 Schuld; die 300 des Überzogenen kommen auf beiden Seiten dazu
    expect(a.getrennt).toBe(300_00);
    expect(a.report.konten).toMatchObject({
      "aktiva.B": [
        { account: "0920", saldo: 300_00 },
        { account: "1200", saldo: 400_00 },
      ],
      "passiva.C": [{ account: "0920", saldo: -900_00 }],
    });
    expect(a.vermerke).toEqual([
      { posten: "aktiva.B", label: "davon Forderungen gegen Gesellschafter", betrag: 300_00 },
      { posten: "passiva.C", label: "davon gegenüber Gesellschaftern", betrag: 900_00 },
    ]);
    expect(a.report.aktiva).toBe(a.report.passiva);
  });
});
