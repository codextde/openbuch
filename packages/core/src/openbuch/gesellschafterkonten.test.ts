import { describe, expect, it } from "vitest";
import { privatSeite } from "../gbr.ts";
import { abschluss, postenForSaldo } from "../hgb.ts";
import { GESELLSCHAFTERKONTEN, type GesellschafterRolle, type Kapitalkonto, teilhafterKonto, vollhafterPrivatkonto } from "./gesellschafterkonten.ts";

describe("Konten je Gesellschafter (DATEV 2026)", () => {
  it("führt Privatkonten der Kommanditisten gleich gegliedert hinter denen der Vollhafter", () => {
    expect(teilhafterKonto("SKR03", "1800")).toBe("1900");
    expect(teilhafterKonto("SKR03", "1890")).toBe("1990");
    expect(teilhafterKonto("SKR04", "2100")).toBe("2500");
    expect(teilhafterKonto("SKR04", "2180")).toBe("2580");
    expect(teilhafterKonto("SKR04", "2390")).toBe("2790");
    expect(teilhafterKonto("SKR03", "1200")).toBe("1200");
    expect(vollhafterPrivatkonto("SKR04", "2150")).toBeNull();
    expect(vollhafterPrivatkonto("SKR04", "2550")).toBe("2150");
  });

  it("kennt die Seite der Privatkonten beider Rollen", () => {
    expect(privatSeite("SKR03", "1990")).toBe("einlage");
    expect(privatSeite("SKR03", "1910")).toBe("entnahme");
    expect(privatSeite("SKR04", "2580")).toBe("einlage");
    expect(privatSeite("SKR04", "2650")).toBe("entnahme");
    expect(privatSeite("SKR04", "2070")).toBeNull();
  });

  it("ordnet jedes Kapitalkonto und seinen Anteil demselben Posten zu", () => {
    for (const kontenrahmen of ["SKR03", "SKR04"] as const)
      for (const rolle of ["vollhafter", "teilhafter"] as GesellschafterRolle[])
        for (const art of ["fest", "variabel", "verlust", "darlehen"] as Kapitalkonto[]) {
          const konten = GESELLSCHAFTERKONTEN[kontenrahmen][rolle];
          const posten = postenForSaldo(kontenrahmen, konten[art], -100);
          expect(posten, `${kontenrahmen} ${rolle} ${art}`).toBe(art === "darlehen" ? "passiva.C" : "passiva.A");
          expect(postenForSaldo(kontenrahmen, konten.anteil[art], -100), `${kontenrahmen} ${rolle} Anteil ${art}`).toBe(posten);
        }
  });

  it("lässt Kapitalkonten der Klasse 9 in die Bilanz, 9000 bleibt offener Vortrag", () => {
    const bericht = abschluss("SKR03", [
      { account: "1200", saldo: 500_00 },
      { account: "9141", saldo: -300_00 },
      { account: "9950", saldo: 200_00 },
      { account: "0900", saldo: -400_00 },
    ]);
    expect(bericht.bilanz["passiva.A"]).toBe(700_00);
    expect(bericht.bilanz["aktiva.B"]).toBe(700_00);
    expect(bericht.offeneVortraege).toEqual([]);
    expect(abschluss("SKR03", [{ account: "9000", saldo: 1 }]).offeneVortraege).toHaveLength(1);
  });
});
