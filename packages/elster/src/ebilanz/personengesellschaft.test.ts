import {
  eigenkapitalkonten,
  ebilanzZuordnung,
  GESELLSCHAFTERKONTEN,
  gesellschaftPosition,
  kapitalpositionen,
  type Kontenentwicklung,
  type Rechtsform,
} from "@haben/core";
import { describe, expect, it } from "vitest";
import type { EbilanzGesellschafter } from "./kapitalkonten.ts";
import { ebilanzPositionen } from "./taxonomie.ts";
import { buildEbilanzXml, type EbilanzInput, ebilanzKontensalden, ebilanzPruefen, ebilanzWerte } from "./xbrl.ts";

const konto = (werte: Partial<Kontenentwicklung>): Kontenentwicklung => {
  const k = { anfang: 0, einlagen: 0, entnahmen: 0, ergebnis: 0, umbuchungen: 0, ...werte };
  return { ...k, ende: k.anfang + k.einlagen + k.entnahmen + k.ergebnis + k.umbuchungen };
};
const person = (g: Pick<EbilanzGesellschafter, "nummer" | "name" | "konten"> & Partial<EbilanzGesellschafter>): EbilanzGesellschafter => ({
  rolle: "vollhafter",
  person: "natuerlich",
  steuernummer13: null,
  idNr: "86095742719",
  anteil: { zaehler: 1, nenner: 2 },
  sonderbilanz: false,
  ergaenzungsbilanz: false,
  ...g,
});

/** GmbH & Co. KG: Komplementärin ohne Anteil, zwei Kommanditisten, einer mit negativem Kapital und Vergütung */
function kg(taxonomie: "6.9" | "6.10", rechtsform: Rechtsform = "gmbh_co_kg"): EbilanzInput {
  const { teilhafter: t, vollhafter: v } = GESELLSCHAFTERKONTEN.SKR03;
  const betrieblich = [
    { account: "1200", saldo: 11_000_00 },
    { account: "8400", saldo: -30_000_00 },
    { account: "4930", saldo: 1_000_00 },
    { account: "4128", saldo: 19_000_00 },
  ].map((s) => ebilanzZuordnung("SKR03", [s]).zuordnung[0]!);
  const kapital = kapitalpositionen("SKR03", [
    { rolle: "vollhafter", salden: [{ account: v.variabel, saldo: 0 }] },
    {
      rolle: "teilhafter",
      salden: [
        { account: t.fest, saldo: -10_000_00 },
        { account: t.anteil.darlehen, saldo: -5_000_00 },
        { account: t.entnahme, saldo: 2_000_00 },
      ],
    },
    {
      rolle: "teilhafter",
      salden: [
        { account: t.fest, saldo: -10_000_00 },
        { account: t.verlust, saldo: 22_000_00 },
        { account: t.anteil.verlust, saldo: -5_000_00 },
        { account: t.nichtEingefordert, saldo: 4_000_00 },
      ],
    },
  ]);
  const zuordnung = [...betrieblich.map((z) => ({ ...z, position: gesellschaftPosition("SKR03", z) })), ...kapital];
  // Eröffnung: Bank 3.000 €, Verbindlichkeiten 9.000 €, Kapital 10.000 € und −16.000 €
  zuordnung.push({ account: "1600", saldo: -9_000_00, position: "bs.eqLiab.liab.trade.genOther" });
  return {
    year: taxonomie === "6.9" ? 2026 : 2027,
    taxonomie,
    rechtsform,
    einkunftsart: "gewerbe",
    werte: { ...ebilanzWerte(zuordnung, taxonomie, "personen"), "fpl.netIncome": 10_000_00 },
    konten: ebilanzKontensalden(zuordnung, () => "", taxonomie),
    anlagen: [],
    bvv: { eigenkapitalVorjahr: -6_000_00, einlagen: 0, ausschuettungen: 5_000_00 },
    gesellschafter: [
      person({ nummer: 1, name: "Verwaltungs-GmbH", person: "koerperschaft", anteil: { zaehler: 0, nenner: 2 }, konten: eigenkapitalkonten({}) }),
      person({
        nummer: 2,
        name: "Kaya",
        rolle: "teilhafter",
        konten: eigenkapitalkonten({ fest: konto({ anfang: 10_000_00 }), darlehen: konto({ ergebnis: 5_000_00, entnahmen: -2_000_00 }) }),
      }),
      person({
        nummer: 3,
        name: "Berg",
        rolle: "teilhafter",
        sonderbilanz: true,
        konten: eigenkapitalkonten({
          fest: konto({ anfang: 10_000_00 }),
          verlust: konto({ anfang: -22_000_00, ergebnis: 5_000_00 }),
          nichtEingefordert: konto({ anfang: -4_000_00 }),
        }),
      }),
    ],
    steuernummer13: "5192050001265",
    firma: { name: "Muster GmbH & Co. KG", strasse: "Hafenallee 3", plz: "28217", ort: "Bremen" },
    herstellerId: "12345",
    produktVersion: "0.0.0",
    test: true,
    erstellt: "2028-03-01",
  };
}

const fakt = (xml: string, position: string, context = "[DI]-AKTJAHR") =>
  new RegExp(`<de-gaap-ci:${position.replaceAll(".", "\\.")} contextRef="${context.replaceAll(".", "\\.")}"[^>]*>([^<]*)<`).exec(xml)?.[1];

describe.each(["6.9", "6.10"] as const)("E-Bilanz einer Personengesellschaft, Taxonomie %s", (taxonomie) => {
  it("Kapitalanteile, Fehlbetrag, Verrechnung und Vergütungen stehen auf den Positionen für Mitunternehmer", () => {
    const summen = ebilanzPruefen(kg(taxonomie));
    expect(summen.get("bs.eqLiab.equity.subscribed.limitedLiablePartners")).toBe(10_000_00);
    // 10.000 € Einlage − 4.000 € nicht eingefordert − 17.000 € Verlust = −11.000 €
    expect(summen.get("bs.ass.deficitNotCoveredByCapital.lossLimitedLiablePartnerS")).toBe(7_000_00);
    expect(summen.get("bs.ass.deficitNotCoveredByCapital.unpaidContributionLimitedLiablelPartner")).toBe(-4_000_00);
    expect(summen.get("bs.ass.deficitNotCoveredByCapital")).toBe(11_000_00);
    expect(summen.get("bs.eqLiab.liab.shareholders.limitedPartner")).toBe(3_000_00);
    expect(summen.get("is.netIncome.regular.operatingTC.staff.salaries.salariedPartnersEStG15")).toBe(19_000_00);
    expect(summen.get("is.netIncome.regular.operatingTC.otherCost.otherOrdinary")).toBe(1_000_00);
    expect(summen.get("bs.ass")).toBe(summen.get("bs.eqLiab"));
    expect(summen.get("BVV.profitLoss")).toBe(10_000_00);
  });

  it("die Kapitalkontenentwicklung nennt je Gesellschafter seine Konten, seine Gruppe und die Summe", () => {
    const xml = buildEbilanzXml(kg(taxonomie));
    const ende = "table.kke.sumEquityAccounts.sumYearEnd";
    expect(fakt(xml, ende, "D-KKE-3.limitedPartners.VVK")).toBe("-17000.00");
    expect(fakt(xml, ende, "D-KKE-3.limitedPartners")).toBe("-11000.00");
    expect(fakt(xml, `${ende}.begin`, "D-KKE-3")).toBe("-16000.00");
    // Gewinnanteil auf dem Verrechnungskonto: Ergebnis und Entnahme
    expect(fakt(xml, `${ende}.incomeShare`, "D-KKE-2.limitedPartners.VK")).toBe("5000.00");
    expect(fakt(xml, `${ende}.withdrawals`, "D-KKE-2.limitedPartners.VK")).toBe("5000.00");
    // Die Komplementärin ohne Einlage steht mit einem leeren Festkapital da
    expect(fakt(xml, ende, "D-KKE-1.unlimitedPartners.FK")).toBe("0.00");
    expect(xml).toContain('<xbrldi:typedMember dimension="de-gaap-ci:dim_partnerKey"><de-gaap-ci:dim_keyType>3</de-gaap-ci:dim_keyType>');
    expect(fakt(xml, "fplgm.net")).toBe("10000.00");
  });

  it("die Stammdaten nennen Rechtsform, Gesamthandsbilanz, Berichtsteile und je Gesellschafter seine Angaben", () => {
    const xml = buildEbilanzXml(kg(taxonomie));
    expect(xml).toContain("legalStatus.legalStatus.GKG");
    expect(xml).toContain("statementTypeTax.GHB");
    for (const teil of ["SGE", "SGEP", "KKE"]) expect(xml).toContain(`reportElements.${teil} contextRef="D-AKTJAHR"/>`);
    expect(xml.match(/<de-gcd:genInfo\.company\.id\.shareholder>/g)).toHaveLength(3);
    expect(xml).toContain("shareholder.group.genPartnerFullyLiable");
    expect(xml).toContain("shareholder.group.limPartner");
    expect(xml).toMatch(/ShareDivideKey\.numerator [^>]*>0</);
    expect(xml).toMatch(/SpecialBalanceRequired [^>]*>true</);
    expect(buildEbilanzXml({ ...kg(taxonomie), rechtsform: "gbr" })).toContain("shareholder.group.genPartnerOther");
    expect(buildEbilanzXml({ ...kg(taxonomie), rechtsform: "ohg" })).toContain("shareholder.group.genPartnerPersLiableOHG");
  });

  it("alle belegten Positionen gelten für Personengesellschaften", () => {
    const erlaubt = ebilanzPositionen(taxonomie, "personen");
    expect([...ebilanzPruefen(kg(taxonomie)).keys()].filter((p) => !erlaubt[p])).toEqual([]);
  });

  it("weist abweichende Kapitalkonten, fehlende Vollhafter und unvollständige Schlüssel zurück", () => {
    const input = kg(taxonomie);
    const [gmbh, kaya, berg] = input.gesellschafter!;
    expect(() => ebilanzPruefen({ ...input, gesellschafter: [gmbh!, kaya!] })).toThrow(/Kapitalkonten der Gesellschafter/);
    expect(() => ebilanzPruefen({ ...input, gesellschafter: [kaya!, berg!] })).toThrow(/persönlich haftenden/);
    expect(() => ebilanzPruefen({ ...input, gesellschafter: [gmbh!, { ...kaya!, anteil: { zaehler: 1, nenner: 4 } }, berg!] })).toThrow(/kein Ganzes/);
  });
});
