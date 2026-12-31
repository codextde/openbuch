import { describe, expect, it } from "vitest";
import { kindKrankTage, nettoJeTag, ohneArbeit, schutzfrist, tageImMonat, zeitenOhneLohn, zuschussJeTag } from "./index.ts";

/* Schutzfristen nach § 3 MuSchG; die Beispiele hat die Rechnung der Krankenkassen: 99 Tage mit dem Tag der Entbindung */

describe("Schutzfristen", () => {
  it("beginnen sechs Wochen vor dem Termin und enden acht Wochen nach der Geburt", () => {
    expect(schutzfrist({ termin: "2026-10-15" })).toEqual({ von: "2026-09-03", bis: "2026-12-10" });
    expect(schutzfrist({ termin: "2026-10-15", geburt: "2026-10-15" })).toEqual({ von: "2026-09-03", bis: "2026-12-10" });
  });

  it("geben bei früher Geburt die verlorenen Tage danach dazu, bei später bleibt es bei acht Wochen", () => {
    expect(schutzfrist({ termin: "2026-10-15", geburt: "2026-10-10" })?.bis).toBe("2026-12-10");
    expect(schutzfrist({ termin: "2026-10-15", geburt: "2026-10-20" })).toEqual({ von: "2026-09-03", bis: "2026-12-15" });
  });

  it("dauern bei Früh- und Mehrlingsgeburten zwölf Wochen und höchstens sechs weitere", () => {
    // Zehn Wochen zu früh: 84 + 42 Tage nach der Geburt, Beginn am Tag der Geburt
    expect(schutzfrist({ termin: "2026-10-15", geburt: "2026-08-06", verlaengert: true })).toEqual({ von: "2026-08-06", bis: "2026-12-10" });
  });

  it("gibt es seit Juni 2025 auch nach einer Fehlgeburt", () => {
    expect(schutzfrist({ geburt: "2026-05-04", fehlgeburt: 13 })).toEqual({ von: "2026-05-04", bis: "2026-05-18" });
    expect(schutzfrist({ geburt: "2026-05-04", fehlgeburt: 20 })).toEqual({ von: "2026-05-04", bis: "2026-06-29" });
    expect(schutzfrist({ fehlgeburt: 17 })).toBeNull();
  });
});

describe("Zuschuss zum Mutterschaftsgeld", () => {
  const monat = (netto: number, stunden?: number) => ({ brutto: netto, netto, ...(stunden ? { stunden } : {}) });

  it("teilt beim festen Monatslohn durch 30 Tage je Monat", () => {
    // Haufe, Praxisbeispiel „gleichbleibendes Monatsentgelt“: 1.300 € netto, 43,33 € je Tag, Zuschuss 30,33 €
    const netto = nettoJeTag([monat(1300_00), monat(1300_00), monat(1300_00)], null)!;
    expect(netto).toBe(43_33);
    expect(zuschussJeTag(netto)).toBe(30_33);
    expect(nettoJeTag([monat(1300_00)], null)).toBe(43_33);
  });

  it("rechnet beim Stundenlohn das Netto je Stunde auf die Woche um", () => {
    // 3.600 € netto in 480 Stunden sind 7,50 € je Stunde, bei 40 Stunden in der Woche 300 € in sieben Tagen
    expect(nettoJeTag([monat(1200_00, 160_00), monat(1100_00, 150_00), monat(1300_00, 170_00)], 40_00)).toBe(42_86);
    expect(nettoJeTag([monat(1200_00)], 40_00)).toBeNull();
    expect(nettoJeTag([], null)).toBeNull();
  });

  it("teilt schwankenden Lohn durch die Kalendertage mit Lohn (Rundschreiben, Beispiele 35 und 43)", () => {
    const tage = (netto: number, tage: number) => ({ ...monat(netto), tage });
    expect(nettoJeTag([tage(336_00, 28), tage(341_00, 31), tage(345_00, 30)], null)).toBe(11_48);
    // Vier Fehltage im März ohne Lohn
    expect(nettoJeTag([tage(336_00, 28), tage(297_00, 27), tage(390_00, 30)], null)).toBe(12_04);
  });

  it("nimmt beim Stundenlohn die Überstunden in die Woche (Rundschreiben, Beispiele 36 und 39)", () => {
    expect(nettoJeTag([monat(1309_00, 119_00), monat(1232_00, 112_00), monat(1155_00, 105_00)], 28_00)).toBe(44_00);
    // 23,4 Überstunden in drei Monaten sind 1,8 in der Woche: 11 € × 29,8 / 7
    const mit = (stunden: number, ueberstunden: number) => ({ ...monat((stunden * 1100) / 100, stunden), ueberstunden });
    expect(nettoJeTag([mit(128_90, 9_90), mit(122_00, 10_00), mit(108_50, 3_50)], 28_00)).toBe(46_83);
    // 20 € je Stunde, 40 Stunden in der Woche und 17,33 Überstunden im Monat: 2.504,58 € netto
    const voll = { ...monat(2504_58, 190_66), ueberstunden: 17_33 };
    expect(nettoJeTag([voll, voll, voll], 40_00)).toBe(82_57);
    expect(nettoJeTag([voll], 40_00)).toBe(82_57);
  });

  it("fällt bis 13 € je Tag weg und teilt sich bei mehreren Arbeitgebern nach dem Netto auf", () => {
    expect(zuschussJeTag(13_00)).toBe(0);
    expect(zuschussJeTag(9_50)).toBe(0);
    // 40 € und 10 €: zusammen 37 € Zuschuss, davon vier Fünftel
    expect(zuschussJeTag(40_00, 10_00)).toBe(29_60);
    expect(zuschussJeTag(10_00, 40_00)).toBe(7_40);
  });

  it("zählt Kalendertage im Monat bis zum Austritt", () => {
    const frist = { von: "2026-09-03", bis: "2026-12-10" };
    const september = { erster: "2026-09-01", letzter: "2026-09-30" };
    expect(tageImMonat(frist, september, null)).toBe(28);
    expect(tageImMonat(frist, september, "2026-09-10")).toBe(8);
    expect(tageImMonat(frist, { erster: "2026-08-01", letzter: "2026-08-31" }, null)).toBe(0);
    expect(tageImMonat(frist, { erster: "2026-12-01", letzter: "2026-12-31" }, null)).toBe(10);
  });
});

const abwesenheit = {
  id: "a",
  von: "2026-01-10",
  bis: "2027-06-30",
  halbErster: false,
  halbLetzter: false,
  bescheinigungAb: null,
  folgtAuf: null,
  arbeitet: false,
};

it("Elternzeit mit Teilzeit ist nur außerhalb der Teilzeit ohne Lohn", () => {
  const elternzeit = {
    ...abwesenheit,
    art: "elternzeit" as const,
    angaben: {
      phasen: [
        { von: "2026-07-01", bis: "2026-12-31" },
        { von: "2027-05-01", bis: null },
      ],
    },
  };
  expect(zeitenOhneLohn(elternzeit, undefined, true)).toEqual([
    { art: "elternzeit", von: "2026-01-10", bis: "2026-06-30" },
    { art: "elternzeit", von: "2027-01-01", bis: "2027-04-30" },
  ]);
  expect(ohneArbeit({ ...elternzeit, arbeitet: true })).toEqual([]);
  expect(ohneArbeit({ ...elternzeit, bis: null, angaben: { phasen: [{ von: "2026-01-10", bis: "2026-03-31" }] } })).toEqual([{ von: "2026-04-01", bis: null }]);
});

it("Kind krank zählt Arbeitstage je Kind, ab 2027 mit weniger Anspruch", () => {
  const krank = (id: string, von: string, bis: string | null, kind?: string) => ({
    ...abwesenheit,
    id,
    art: "kind_krank" as const,
    von,
    bis,
    angaben: kind ? { kind } : {},
  });
  // 30.4. Donnerstag, 1.5. Feiertag, dann Wochenende
  const zeilen = [krank("1", "2026-04-30", "2026-05-04", "Mia"), krank("2", "2026-06-01", null, "Paul"), krank("3", "2026-12-31", "2027-01-05")];
  const p = { arbeitszeit: [800, 800, 800, 800, 800, 0, 0], feiertage: new Map([["2026-05-01", "Tag der Arbeit"]]) };
  expect(kindKrankTage(2026, zeilen, p, "2026-06-02")).toEqual({
    jahr: 2026,
    jeKind: 15,
    gesamt: 35,
    kinder: [
      { kind: "Mia", tage: 2 },
      { kind: "Paul", tage: 2 },
      { kind: "", tage: 1 },
    ],
    tage: 5,
  });
  expect(kindKrankTage(2027, zeilen, { ...p, feiertage: new Map([["2027-01-01", "Neujahr"]]) }, "2026-06-02")).toMatchObject({
    jeKind: 10,
    gesamt: 25,
    tage: 2,
  });
});
