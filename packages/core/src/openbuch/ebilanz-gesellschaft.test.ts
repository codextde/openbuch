import { describe, expect, it } from "vitest";
import { eigenkapitalkonten, gesellschaftPosition, kapitalpositionen, restlaufzeitPositionen } from "./ebilanz-gesellschaft.ts";
import { GESELLSCHAFTERKONTEN, MITUNTERNEHMER_KONTEN } from "./gesellschafterkonten.ts";
import type { Kontenentwicklung } from "./gesellschafterkapital.ts";

const konto = (werte: Partial<Kontenentwicklung>): Kontenentwicklung => {
  const k = { anfang: 0, einlagen: 0, entnahmen: 0, ergebnis: 0, umbuchungen: 0, ...werte };
  return { ...k, ende: k.anfang + k.einlagen + k.entnahmen + k.ergebnis + k.umbuchungen };
};

describe.each(["SKR03", "SKR04"] as const)("Kapital in der E-Bilanz, %s", (kr) => {
  const { vollhafter: v, teilhafter: t } = GESELLSCHAFTERKONTEN[kr];

  it("trennt Kapital, Verrechnung und ausstehende Einlagen nach Haftung", () => {
    const zeilen = kapitalpositionen(kr, [
      {
        rolle: "vollhafter",
        salden: [
          { account: v.fest, saldo: -100_00 },
          { account: v.anteil.variabel, saldo: -50_00 },
          { account: v.darlehen, saldo: -30_00 },
        ],
      },
      {
        rolle: "teilhafter",
        salden: [
          { account: t.fest, saldo: -200_00 },
          { account: t.nichtEingefordert, saldo: 80_00 },
          { account: t.ausstehend, saldo: 20_00 },
          { account: t.entnahme, saldo: 15_00 },
        ],
      },
    ]);
    expect(zeilen.map((z) => [z.account, z.position, z.saldo])).toEqual([
      [v.fest, "bs.eqLiab.equity.subscribed.unlimitedLiablePartners", -100_00],
      [v.anteil.variabel, "bs.eqLiab.equity.subscribed.unlimitedLiablePartners", -50_00],
      [v.darlehen, "bs.eqLiab.liab.shareholders.unlimitedPartner", -30_00],
      [t.fest, "bs.eqLiab.equity.subscribed.limitedLiablePartners", -200_00],
      [t.nichtEingefordert, "bs.eqLiab.equity.subscribed.limitedLiablePartners.unpaidCap", 80_00],
      [t.ausstehend, "bs.ass.currAss.receiv.unpaidCapitalPartners.limitedLiable", 20_00],
      [t.entnahme, "bs.ass.currAss.receiv.shareholders.limitedLiable", 15_00],
    ]);
  });

  it("weist nur den negativen Kapitalanteil auf der Aktivseite aus, derselbe Kontenstand zweier Personen bleibt getrennt", () => {
    const zeilen = kapitalpositionen(kr, [
      { rolle: "teilhafter", salden: [{ account: t.fest, saldo: -200_00 }] },
      { rolle: "teilhafter", salden: [{ account: t.fest, saldo: -100_00 }] },
      {
        rolle: "teilhafter",
        salden: [
          { account: t.fest, saldo: -100_00 },
          { account: t.verlust, saldo: 160_00 },
        ],
      },
    ]);
    const verlust = "bs.ass.deficitNotCoveredByCapital.lossLimitedLiablePartnerS";
    expect(zeilen).toEqual([
      { account: t.fest, position: "bs.eqLiab.equity.subscribed.limitedLiablePartners", saldo: -300_00 },
      { account: t.fest, position: verlust, saldo: -100_00 },
      { account: t.verlust, position: verlust, saldo: 160_00 },
    ]);
  });

  it("Restlaufzeiten: der lange Teil des gemeinsamen Verrechnungskontos steht bei den Schulden, was einer überzogen hat, ist fällig", () => {
    const zuordnung = [
      ...kapitalpositionen(kr, [
        {
          rolle: "teilhafter",
          salden: [
            { account: t.darlehen, saldo: 60_00 },
            { account: t.einlage, saldo: -200_00 },
          ],
        },
        { rolle: "teilhafter", salden: [{ account: t.entnahme, saldo: 30_00 }] },
      ]),
      { account: "1", position: "bs.eqLiab.liab.bank", saldo: -500_00 },
      { account: "2", position: "bs.ass.currAss.cashEquiv.bank", saldo: 70_00 },
    ];
    expect(
      restlaufzeitPositionen(
        kr,
        zuordnung,
        new Map([
          [t.darlehen, 100_00],
          ["1", 400_00],
        ]),
      ),
    ).toEqual({
      "bs.eqLiab.liab.shareholders.upTo1year": 40_00,
      "bs.eqLiab.liab.shareholders.above1year": 100_00,
      "bs.eqLiab.liab.bank.upTo1year": 100_00,
      "bs.eqLiab.liab.bank.above1year": 400_00,
      "bs.eqLiab.liab.upTo1year": 140_00,
      "bs.eqLiab.liab.above1year": 500_00,
      "bs.ass.currAss.receiv.shareholders.upTo1year": 30_00,
    });
  });

  it("ordnet Vergütungen an Mitunternehmer ihren eigenen Positionen zu", () => {
    const position = (account: string) =>
      gesellschaftPosition(kr, { account, position: "is.netIncome.regular.operatingTC.otherCost.misc" }).split(".").slice(-2).join(".");
    expect(Object.fromEntries(Object.entries(MITUNTERNEHMER_KONTEN[kr]).map(([art, account]) => [art, position(account)]))).toEqual({
      taetigkeit: "salaries.salariedPartnersEStG15",
      darlehen: "regularInterest.partners",
      unbeweglich: "leaseFix.partners",
      beweglich: "leaseMoveable.partners",
      rechte: "otherCost.otherRemunerationPartners",
    });
    expect(position(kr === "SKR03" ? "4137" : "6118")).toBe("socExp.partnersEStG15");
    expect(position(kr === "SKR03" ? "4949" : "6824")).toBe("otherCost.liabilityRemunerationPartners");
    expect(position(kr === "SKR03" ? "4900" : "6300")).toBe("otherCost.misc");
  });
});

describe("Entwicklung der Eigenkapitalkonten", () => {
  it("fasst die variablen Konten zusammen und lässt leere Konten weg", () => {
    expect(eigenkapitalkonten({ fest: konto({ anfang: 100 }), variabel: konto({ ergebnis: 40, entnahmen: -10 }), konto3: konto({ einlagen: 5 }) })).toEqual([
      { art: "fest", ...konto({ anfang: 100 }) },
      { art: "variabel", ...konto({ ergebnis: 40, entnahmen: -10, einlagen: 5 }) },
    ]);
    expect(eigenkapitalkonten({})).toEqual([{ art: "fest", ...konto({}) }]);
  });

  // FAQ zur E-Bilanz, Stand Januar 2026: Ergebnisanteil und zugleich Entnahme
  it("ein Gewinnanteil auf dem Darlehenskonto ist Ergebnis und Entnahme, ein Verlust Ergebnis und Einlage", () => {
    expect(eigenkapitalkonten({ fest: konto({ anfang: 100 }), darlehen: konto({ ergebnis: 30 }) })[1]).toEqual({
      art: "variabel",
      ...konto({ ergebnis: 30, entnahmen: -30 }),
    });
    expect(eigenkapitalkonten({ darlehen: konto({ ergebnis: -30 }) })[1]).toEqual({ art: "variabel", ...konto({ ergebnis: -30, einlagen: 30 }) });
  });

  it("eine Umbuchung ins Fremdkapital ist eine Entnahme, von dort eine Einlage; innerhalb des Eigenkapitals bleibt sie eine Umbuchung", () => {
    const entnahme = eigenkapitalkonten({
      fest: konto({ anfang: 100, umbuchungen: 20 }),
      variabel: konto({ anfang: 90, umbuchungen: -50 }),
      darlehen: konto({ umbuchungen: 30 }),
    });
    expect(entnahme).toEqual([
      { art: "fest", ...konto({ anfang: 100, umbuchungen: 20 }) },
      { art: "variabel", ...konto({ anfang: 90, umbuchungen: -20, entnahmen: -30 }) },
    ]);
    const einlage = eigenkapitalkonten({ fest: konto({ umbuchungen: 40 }), darlehen: konto({ anfang: 40, umbuchungen: -40 }) });
    expect(einlage).toEqual([{ art: "fest", ...konto({ einlagen: 40 }) }]);
  });
});
