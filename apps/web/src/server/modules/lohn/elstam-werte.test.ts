import type { ElstamBeitraege, ElstamMerkmale } from "@haben/elster";
import { describe, expect, it } from "vitest";
import type { ElstamWerte } from "../../db/openbuch/lohn-steuer.ts";
import { elstamStaende } from "./elstam-werte.ts";

const merkmale = (gueltigAb: string, teil: Partial<ElstamMerkmale> = {}): ElstamMerkmale => ({
  gueltigAb,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  konfessionPartner: null,
  freibetrag: 0,
  freibetragJahr: 0,
  hinzurechnung: 0,
  hinzurechnungJahr: 0,
  ...teil,
});
const beitrag = (gueltigAb: string, gueltigBis: string, euro: number): ElstamBeitraege => ({
  gueltigAb,
  gueltigBis,
  kvZuschuss: euro * 100,
  kvVorsorge: (euro - 100) * 100,
  pvZuschuss: 50_00,
  pvVorsorge: 40_00,
});
const { gueltigAb: _, konfessionPartner: __, ...ALT } = merkmale("");
const gesetzlich = (): ElstamWerte => ({ ...ALT, steuerklasse: 4, konfession: "ev" });
const privat = (): ElstamWerte => ({ ...gesetzlich(), pkvBasisbeitrag: 300_00, pkvBeitragKv: 400_00, pkvBeitragPv: 30_00 });

describe("Merkmale aus einer Liste der ELStAM", () => {
  it("nimmt je Monat die Merkmale, die an seinem letzten Tag gelten (R 39b.5 Abs. 1 LStR)", () => {
    // Heirat am 15. Mai, Rückkehr in Klasse IV am 20. Mai: Für den Mai zählt der Stand am 31.
    const staende = elstamStaende(
      {
        merkmale: [merkmale("2026-05-20", { steuerklasse: 4 }), merkmale("2026-05-15", { steuerklasse: 3 }), merkmale("2026-07-01", { konfession: "rk" })],
        beitraege: [],
      },
      gesetzlich,
    );
    expect(staende.map((s) => [s.ab, s.werte.steuerklasse, s.werte.konfession])).toEqual([
      ["2026-05", 4, null],
      ["2026-07", 1, "rk"],
    ]);
  });

  it("setzt Beiträge zur privaten Versicherung zusammen: Basisbeitrag aus Kranken- und Pflegeversicherung, ohne die Steuermerkmale zu ändern", () => {
    const staende = elstamStaende({ merkmale: [], beitraege: [beitrag("2026-01", "2026-06", 600), beitrag("2026-07", "2026-12", 650)] }, privat);
    expect(staende).toEqual([
      { ab: "2026-01", werte: { ...gesetzlich(), pkvBasisbeitrag: 540_00, pkvBeitragKv: 600_00, pkvBeitragPv: 50_00 } },
      { ab: "2026-07", werte: { ...gesetzlich(), pkvBasisbeitrag: 590_00, pkvBeitragKv: 650_00, pkvBeitragPv: 50_00 } },
    ]);
  });

  it("endet die private Versicherung im Jahr, ist der Beitrag danach null; am Jahresende sagt die Liste nichts über das nächste Jahr", () => {
    const [, danach] = elstamStaende({ merkmale: [], beitraege: [beitrag("2026-01", "2026-04", 600)] }, privat);
    expect(danach).toMatchObject({ ab: "2026-05", werte: { pkvBasisbeitrag: 0, pkvBeitragKv: 0, pkvBeitragPv: 0 } });
    const januar = elstamStaende({ merkmale: [merkmale("2027-01-01")], beitraege: [beitrag("2026-01", "2026-12", 600)] }, privat).at(-1);
    expect(januar).toMatchObject({ ab: "2027-01", werte: { steuerklasse: 1, pkvBasisbeitrag: 300_00 } });
  });

  it("lässt Beiträge bei gesetzlich Versicherten weg und lehnt eine Religionsgemeinschaft ab, die OpenBuch nicht rechnet", () => {
    expect(elstamStaende({ merkmale: [], beitraege: [beitrag("2026-01", "2026-12", 600)] }, gesetzlich)).toEqual([]);
    expect(() => elstamStaende({ merkmale: [merkmale("2026-01-01", { konfession: "fb" })], beitraege: [] }, gesetzlich)).toThrow("„fb“");
  });
});
