import { describe, expect, it } from "vitest";
import { type Bonzeile, type Kassenbon, kassenbonZeilen, kleinbetragHinweis, TEST_BELEG, TSE_AUSFALL_TEXT } from "./bon.ts";
import { kassenSteuerSummen } from "./steuern.ts";

/* Alle Daten sind erfunden. */

const brot = { text: "Roggenbrot", menge: 1000, einheit: "Stk", einzelpreis: 4_20, betrag: 4_20, steuer: "ermaessigt" } as const;
const tuete = { text: "Papiertüte", menge: 1000, einheit: "Stk", einzelpreis: 30, betrag: 30, steuer: "voll" } as const;

export const musterbon = (aenderung: Partial<Kassenbon> = {}): Kassenbon => {
  const positionen = aenderung.positionen ?? [brot, brot, tuete];
  return {
    firma: { name: "Hofladen Muster", strasse: "Dorfstraße 1", plz: "12345", ort: "Musterstadt", steuernummer: "12/345/67890", ustId: "" },
    kasse: { name: "Tresen", seriennummer: "OB-7K2M9QX4", fusszeile: "Danke für deinen Einkauf" },
    art: "verkauf",
    abgebrochen: false,
    nummer: 17,
    zNummer: 3,
    beginn: "2027-01-04T09:30:12.000Z",
    ende: "2027-01-04T09:30:40.000Z",
    positionen,
    steuern: kassenSteuerSummen(positionen),
    summe: positionen.reduce((summe, p) => summe + p.betrag, 0),
    zahlungen: [{ name: "Bar", betrag: 8_70 }],
    gegeben: 10_00,
    tse: {
      kasse: "OB-7K2M9QX4",
      vorgangsdaten: "Beleg^0.30_8.40_0.00_0.00_0.00^8.70:Bar",
      transaktion: 21,
      zaehler: 44,
      start: "2027-01-04T09:30:13.000Z",
      ende: "2027-01-04T09:30:41.000Z",
      algorithmus: "ecdsa-plain-SHA384",
      zeitformat: "unixTime",
      signatur: "c2lnbmF0dXI=",
      schluessel: "a2V5",
      seriennummer: "ab".repeat(32),
    },
    storniert: null,
    rechnung: null,
    test: false,
    ...aenderung,
  };
};

const texte = (zeilen: Bonzeile[]) =>
  zeilen.flatMap((z) => (z.art === "text" ? [z.text] : z.art === "paar" ? [`${z.links} | ${z.rechts}`] : z.art === "qr" ? [z.daten] : [])).join("\n");

describe("Inhalt des Kassenbelegs (§ 6 KassenSichV)", () => {
  it("nennt alle Pflichtangaben", () => {
    const text = texte(kassenbonZeilen(musterbon())).replaceAll("\u00a0", " ");
    for (const angabe of [
      "Hofladen Muster",
      "Dorfstraße 1",
      "12345 Musterstadt",
      "Steuernummer 12/345/67890",
      "Kassenbeleg 17 | 04.01.2027, 10:30:40",
      "Roggenbrot | 8,40 B",
      "2 Stk × 4,20",
      "Papiertüte | 0,30 A",
      // Auch die Menge 1 steht da (§ 6 Satz 1 Nr. 3 KassenSichV)
      "1 Stk × 0,30",
      "Summe | 8,70 €",
      "Bar | 8,70",
      "Rückgeld | 1,30",
      "B Umsatzsteuer 7 % | 0,55",
      "netto 7,85, brutto | 8,40",
      "Kasse OB-7K2M9QX4",
      `TSE ${"ab".repeat(32)}`,
      "TSE-Transaktion 21, Signaturzähler 44",
      "TSE-Start 2027-01-04T09:30:13.000Z",
      "TSE-Stopp 2027-01-04T09:30:41.000Z",
      "Prüfwert c2lnbmF0dXI=",
      "V0;OB-7K2M9QX4;Kassenbeleg-V1;Beleg^0.30_8.40_0.00_0.00_0.00^8.70:Bar;21;44;",
    ])
      expect(text).toContain(angabe);
    expect(text).not.toContain(TEST_BELEG);
  });

  it("sagt statt des QR-Codes, dass die TSE ausgefallen ist, mit den Zeiten der Kasse", () => {
    const zeilen = kassenbonZeilen(musterbon({ tse: null }));
    expect(zeilen.some((z) => z.art === "qr")).toBe(false);
    expect(texte(zeilen)).toContain(TSE_AUSFALL_TEXT);
    expect(texte(zeilen)).toContain("Beginn 04.01.2027, 10:30:12");
  });

  it("steht bei einem Testbeleg oben und unten, dass er keiner ist", () => {
    const zeilen = kassenbonZeilen(musterbon({ test: true }));
    expect([zeilen[0], zeilen.at(-1)]).toEqual(Array.from({ length: 2 }, () => ({ art: "text", text: TEST_BELEG, stil: "titel" })));
  });

  it("weist ohne Umsatzsteuer keine aus", () => {
    const positionen = [{ ...brot, steuer: "kleinunternehmer" as const }];
    const klein = texte(kassenbonZeilen(musterbon({ positionen })));
    expect(klein).toContain("§ 19 UStG");
    expect(klein).not.toContain("Umsatzsteuer 0");
    const rechnung = texte(kassenbonZeilen(musterbon({ art: "rechnung", rechnung: "RE-2027-0004" })));
    expect(rechnung).toContain("Die Umsatzsteuer steht auf der Rechnung.");
    expect(rechnung).not.toContain("netto");
  });

  it("verweist beim Storno auf den Beleg", () => {
    expect(texte(kassenbonZeilen(musterbon({ art: "storno", storniert: { nummer: 9, ende: "2027-01-03T12:00:00Z" } })))).toContain(
      "Zu Beleg 9 vom 03.01.2027, 13:00:00",
    );
  });

  it("weist über 250 € darauf hin, dass der Beleg keine Rechnung ersetzt", () => {
    expect(kleinbetragHinweis({ art: "verkauf", abgebrochen: false, summe: 250_00 })).toBeNull();
    expect(kleinbetragHinweis({ art: "verkauf", abgebrochen: false, summe: 250_01 })).toContain("250 €");
  });
});
