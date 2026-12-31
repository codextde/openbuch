import { describe, expect, it } from "vitest";
import { bezugsdauer, kugAntragsfrist, mindesterfordernis } from "./dauer.ts";
import { kugAntrag, krankengeldListe, type KugListe } from "./liste.ts";

const monate = (von: string, anzahl: number) => {
  const start = Number(von.slice(0, 4)) * 12 + Number(von.slice(5)) - 1;
  return Array.from({ length: anzahl }, (_, i) => `${Math.floor((start + i) / 12)}-${String(((start + i) % 12) + 1).padStart(2, "0")}`);
};

describe("Bezugsdauer (§ 104 SGB III)", () => {
  it("zählt ab dem ersten Monat mit Zahlung, bis Ende 2026 höchstens 24, danach 12", () => {
    expect(bezugsdauer([], "2026-10")).toEqual({ beginn: "2026-10", nummer: 1, hoechstens: 24 });
    expect(bezugsdauer(monate("2025-10", 14), "2026-12")).toEqual({ beginn: "2025-10", nummer: 15, hoechstens: 24 });
    expect(bezugsdauer(monate("2025-10", 15), "2027-01")).toEqual({ beginn: "2025-10", nummer: 16, hoechstens: 12 });
    expect(bezugsdauer(monate("2026-10", 3), "2027-01")).toEqual({ beginn: "2026-10", nummer: 4, hoechstens: 12 });
  });

  it("verlängert um Monate ohne Zahlung und beginnt nach drei neu", () => {
    expect(bezugsdauer(["2027-01", "2027-02"], "2027-05")).toMatchObject({ beginn: "2027-01", nummer: 3 });
    expect(bezugsdauer(["2027-01", "2027-02"], "2027-06")).toMatchObject({ beginn: "2027-06", nummer: 1 });
  });
});

describe("Antrag", () => {
  it.each([
    // 31.1.2027 ist ein Sonntag
    [2026, 10, "2027-02-01"],
    // 28.2.2027 ist ein Sonntag
    [2026, 11, "2027-03-01"],
    [2026, 12, "2027-03-31"],
    [2027, 1, "2027-04-30"],
  ])("Frist für %i-%i: %s (§ 325 Abs. 3 SGB III, § 26 Abs. 3 SGB X)", (jahr, monat, frist) => {
    expect(kugAntragsfrist(jahr, monat, "NW")).toBe(frist);
  });

  it("verlangt ein Drittel mit mehr als 10 % Ausfall (§ 96 Abs. 1 Nr. 4 SGB III)", () => {
    const genau10 = { soll: 3_000_00, ist: 2_700_00 };
    const mehr = { soll: 3_000_00, ist: 2_699_99 };
    expect(mindesterfordernis(4, [mehr, genau10])).toEqual({ betroffen: 1, noetig: 2, erfuellt: false });
    expect(mindesterfordernis(4, [mehr, mehr])).toMatchObject({ erfuellt: true });
  });

  it("stellt Leistungsantrag, Abrechnungsliste und die Liste der Krankenkasse zusammen", () => {
    const k = {
      soll: 2_640_00,
      ist: 2_040_00,
      fehlt: 600_00,
      satzSoll: 1_400_00,
      satzIst: 1_100_00,
      leistungssatz: 1,
      sollStunden: 176_00,
      jeStunde: 7_50,
    } as const;
    const liste: KugListe = {
      jahr: 2026,
      monat: 10,
      firma: "Muster GmbH",
      betriebsnummer: "12345678",
      kugNummer: "K12345678",
      ausfallNummer: "AA-1",
      abteilung: "",
      beschaeftigte: 5,
      korrektur: true,
      personen: [
        {
          name: "Muster, Erika",
          svNummer: "65170890J003",
          steuerklasse: 4,
          faktor: 912,
          vermerk: "",
          korrektur: true,
          k: { ...k, ausfall: 24_00, krank: 16_00, kug: 180_00, krankengeld: 120_00 },
        },
        { name: "Frei, Tom", svNummer: "", steuerklasse: 1, faktor: 1000, vermerk: "", korrektur: true, k: null },
      ],
    };
    const [angaben, tabelle] = kugAntrag(liste).tabellen;
    expect(angaben!.zeilen.map((z) => z.zellen[1])).toEqual(["5", "1", "1", "0", "24,00", "176,00", 180_00]);
    expect(tabelle!.zeilen.map((z) => z.zellen)).toEqual([
      ["1 K", "Muster, Erika, 65170890J003, Faktor 0,912", "24,00", "16,00", "40,00", 2_640_00, 2_040_00, "IV / 1", 1_400_00, 1_100_00, 7_50, 180_00],
      ["2 K", "Frei, Tom, Versicherungsnummer fehlt", "0,00", "0,00", "0,00", 0, 0, "", 0, 0, 0, 0],
      ["", "Summe", "24,00", "16,00", "40,00", "", "", "", "", "", "", 180_00],
    ]);
    // Spalte 4 endet an der Bemessungsgrenze der Rentenversicherung, mehr als 10 % Ausfall zählt am ganzen Entgelt
    const hoch = { ...liste.personen[0]!, k: { ...k, soll: 10_000_00, ist: 8_800_00, ausfall: 24_00, krank: 0, kug: 180_00, krankengeld: 0 } };
    const [mehr, begrenzt] = kugAntrag({ ...liste, personen: [hoch] }).tabellen;
    expect([mehr!.zeilen[2]!.zellen[1], ...begrenzt!.zeilen[0]!.zellen.slice(2, 7)]).toEqual(["1", "24,00", "0,00", "24,00", 8_450_00, 8_800_00]);
    const kasse = krankengeldListe({ ...liste, personen: liste.personen.slice(0, 1) }, { name: "Testkasse", iban: "DE02120300000000202051", bank: "Testbank" });
    expect(kasse.tabellen[0]!.zeilen.at(-1)!.zellen.at(-1)).toBe(120_00);
  });
});
