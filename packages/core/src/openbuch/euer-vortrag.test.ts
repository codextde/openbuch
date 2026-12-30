import { describe, expect, it } from "vitest";
import { ACCOUNTS } from "../posting.ts";
import { euerVortrag, traegtInDerEuerVor } from "./euer-vortrag.ts";

describe("traegtInDerEuerVor", () => {
  it.each(["SKR03", "SKR04"] as const)("trägt in %s Bestände vor, aber nichts, was in der EÜR zählt", (kr) => {
    const a = ACCOUNTS[kr];
    const ja = [a.bank, a.kasse, a.forderungen, a.verbindlichkeiten, a.geldtransit, a.kreditkartenabrechnung, a.erhalteneAnzahlungen, a.ustNichtFaellig[1900]];
    const nein = [a.erloese[1900], a.ust[1900], a.vorsteuer[1900], a.ustVorauszahlung, a.ustRc, a.vorsteuerRc, a.ustIge[700]];
    expect(ja.filter((konto) => !traegtInDerEuerVor(kr, konto))).toEqual([]);
    expect([...nein, a.privatentnahmen, a.privateinlagen, a.saldenvortrag].filter((konto) => traegtInDerEuerVor(kr, konto))).toEqual([]);
  });

  it("trägt Anlagen und Darlehen vor, sofort abgezogene Geräte nicht", () => {
    expect(["0420", "0485", "0630", "1740"].map((konto) => traegtInDerEuerVor("SKR03", konto))).toEqual([true, true, true, true]);
    expect(traegtInDerEuerVor("SKR03", "0480")).toBe(false);
  });
});

describe("euerVortrag", () => {
  it("gleicht die Vorträge auf 9000 aus und lässt Erlöse und Umsatzsteuer weg", () => {
    const vortrag = euerVortrag(
      "SKR03",
      [
        { account: "1200", saldo: 50_000 },
        { account: "1400", saldo: 11_900 },
        { account: "8400", saldo: -60_000 },
        { account: "1776", saldo: -1_900 },
        { account: "1600", saldo: 0 },
      ],
      [{ account: "1200", saldo: -20_000 }],
    );
    expect(Object.fromEntries(vortrag)).toEqual({ "1200": 30_000, "1400": 11_900, "9000": -41_900 });
  });

  it("behandelt ein eigenes Konto wie seine Elternkategorie", () => {
    const salden = [{ account: "0481", saldo: 40_000 }];
    expect(euerVortrag("SKR03", salden, [], new Map([["0481", "hardware"]])).size).toBe(0);
    expect(euerVortrag("SKR03", salden).get("0481")).toBe(40_000);
  });
});
