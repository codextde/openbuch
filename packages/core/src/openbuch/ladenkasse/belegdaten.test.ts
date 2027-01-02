import { describe, expect, it } from "vitest";
import { kassenbelegV1Problem, TSE_ABBRUCH_DATEN, tseBetrag, tseQrText, tseVorgangsdaten } from "./belegdaten.ts";
import { kassenSteuerFuer, kassenSteuerSummen, NULLSTEUER, verkaufsSteuern } from "./steuern.ts";

// Erwartungswerte: DSFinV-K 2.4, Anhang I, Seiten 117 bis 121 und 124
describe("Datensatz für die TSE", () => {
  it.each([
    ["100 € Umsatz 19 %, bar", [{ steuer: "voll", brutto: 100_00 }], [{ art: "Bar", betrag: 100_00 }], "Beleg^100.00_0.00_0.00_0.00_0.00^100.00:Bar"],
    [
      "50 € 19 %, 50 € 7 %, Visa",
      [
        { steuer: "voll", brutto: 50_00 },
        { steuer: "ermaessigt", brutto: 50_00 },
      ],
      [{ art: "Unbar", betrag: 100_00 }],
      "Beleg^50.00_50.00_0.00_0.00_0.00^100.00:Unbar",
    ],
    ["Privateinlage 100 €", [{ steuer: "nicht_steuerbar", brutto: 100_00 }], [{ art: "Bar", betrag: 100_00 }], "Beleg^0.00_0.00_0.00_0.00_100.00^100.00:Bar"],
    [
      "Privatentnahme und Geldtransit 100 €",
      [{ steuer: "nicht_steuerbar", brutto: -100_00 }],
      [{ art: "Bar", betrag: -100_00 }],
      "Beleg^0.00_0.00_0.00_0.00_-100.00^-100.00:Bar",
    ],
    ["Rechnung bar bezahlt", [{ steuer: "nicht_steuerbar", brutto: 100_00 }], [{ art: "Bar", betrag: 100_00 }], "Beleg^0.00_0.00_0.00_0.00_100.00^100.00:Bar"],
    [
      "QR-Beispiel, 4,05 € und 3,00 €",
      [
        { steuer: "voll", brutto: 4_05 },
        { steuer: "ermaessigt", brutto: 3_00 },
      ],
      [{ art: "Bar", betrag: 7_05 }],
      "Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar",
    ],
    [
      "bar und Karte, Bar zuerst",
      [{ steuer: "kleinunternehmer", brutto: 30_00 }],
      [
        { art: "Unbar", betrag: 20_00 },
        { art: "Bar", betrag: 10_00 },
      ],
      "Beleg^0.00_0.00_0.00_0.00_30.00^10.00:Bar_20.00:Unbar",
    ],
  ] as const)("%s", (_name, steuern, zahlungen, erwartet) => {
    expect(tseVorgangsdaten("Beleg", steuern, zahlungen)).toBe(erwartet);
  });

  it("lässt Zahlungen von 0,00 € weg und bricht ohne Beträge ab", () => {
    expect(tseVorgangsdaten("Beleg", [], [{ art: "Bar", betrag: 0 }])).toBe("Beleg^0.00_0.00_0.00_0.00_0.00^");
    expect(TSE_ABBRUCH_DATEN).toBe("AVBelegabbruch^0.00_0.00_0.00_0.00_0.00^");
  });

  it("schreibt Beträge ohne Rundung und nimmt nur ganze Cent", () => {
    expect([5, -5, 100_000_00, 0].map(tseBetrag)).toEqual(["0.05", "-0.05", "100000.00", "0.00"]);
    expect(() => tseBetrag(0.1)).toThrow(RangeError);
  });

  it("setzt den QR-Code wie im amtlichen Beispiel zusammen", () => {
    expect(
      tseQrText({
        kasse: "AMA-2642",
        vorgangsdaten: "Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar",
        transaktion: 13,
        zaehler: 44131,
        start: "2019-11-22T11:29:48Z",
        ende: "2019-11-22T11:29:49.000Z",
        algorithmus: "ecdsa-plain-SHA384",
        zeitformat: "unixTime",
        signatur: "K8zs",
        schluessel: "BBXN",
      }),
    ).toBe(
      "V0;AMA-2642;Kassenbeleg-V1;Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar;13;44131;2019-11-22T11:29:48.000Z;2019-11-22T11:29:49.000Z;ecdsa-plain-SHA384;unixTime;K8zs;BBXN",
    );
  });

  it("gilt bis Ende 2028", () => {
    expect(kassenbelegV1Problem("2028-12-31")).toBeNull();
    expect(kassenbelegV1Problem("2029-01-01")).toContain("DSFinV-K 3.0");
  });
});

describe("Steuer an der Kasse", () => {
  it("rechnet die Steuer aus der Summe des Belegs, nicht aus den Zeilen", () => {
    // Dreimal 0,99 € zu 19 %: je Zeile 0,16 €, zusammen aber 0,47 €
    expect(kassenSteuerSummen(Array.from({ length: 3 }, () => ({ steuer: "voll" as const, betrag: 99 })))).toEqual([
      { steuer: "voll", brutto: 2_97, netto: 2_50, ust: 47 },
    ]);
  });

  it("gibt Kleinunternehmern nur die Steuerbefreiung und kennt keine anderen Sätze", () => {
    expect(verkaufsSteuern(true)).toEqual(["kleinunternehmer"]);
    expect(kassenSteuerFuer(1900, null, true)).toBe("kleinunternehmer");
    expect([1900, 700, 0, 1600].map((satz) => kassenSteuerFuer(satz, null, false))).toEqual(["voll", "ermaessigt", null, null]);
    expect(NULLSTEUER.map((art) => kassenSteuerFuer(0, art, false))).toEqual(["nullsatz", "steuerfrei"]);
  });
});
