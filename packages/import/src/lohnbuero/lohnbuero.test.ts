import { lohnbueroAusImport, lohnbueroSummen } from "@haben/core";
import { describe, expect, it } from "vitest";
import { lohnbueroCsv, lohnbueroCsvFehlt, lohnbueroCsvTabelle, lohnbueroCsvVorschlag } from "./csv.ts";
import { lohnbueroDatev } from "./datev.ts";

const KOPF = (kr: string, laenge = 4) =>
  `"EXTF";700;21;"Buchungsstapel";13;20261130120000000;;"LO";"";"";1001;12345;20260101;${laenge};20261101;20261130;"Lohn 11/2026";"";1;0;0;"EUR";;"";;;"${kr}";;;"";""`;
const SPALTEN =
  "Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Buchungstext;KOST1 - Kostenstelle";
const bytes = (zeilen: string[]) => new TextEncoder().encode(zeilen.join("\r\n"));

/** Alle Zahlen erfunden: Gehalt 4.080 € mit Firmenwagen 580 €, jede Zeile über das Lohnverrechnungskonto */
const stapel = (kr: "03" | "04", k: Record<string, string>, verrechnung: string) =>
  bytes([
    KOPF(kr),
    SPALTEN,
    `4080,00;S;EUR;${k.gehalt};${verrechnung};;3011;"Gehälter";"Büro"`,
    `864,00;S;EUR;${k.sozial};${verrechnung};;3011;"AG-Anteil";"Büro"`,
    `612,00;H;EUR;${k.steuer};${verrechnung};;3011;"Lohnsteuer";`,
    `1000,00;H;EUR;${k.sv};${verrechnung};;3011;"AOK";`,
    `718,00;H;EUR;${k.sv};${verrechnung};;3011;"Barmer";`,
    `580,00;H;EUR;${k.kfz};${verrechnung};;3011;"Sachbezug Kfz";`,
    `2034,00;H;EUR;${k.netto};${verrechnung};;3011;"Auszahlung";`,
  ]);

const KONTEN = {
  "03": { gehalt: "4120", sozial: "4130", steuer: "1741", sv: "1742", kfz: "8611", netto: "1740" },
  "04": { gehalt: "6020", sozial: "6110", steuer: "3730", sv: "3740", kfz: "4947", netto: "3720" },
} as const;

describe("DATEV-Buchungsstapel eines Lohnbüros", () => {
  it.each([
    ["03", "1755"],
    ["04", "3790"],
  ] as const)("wird zu Zeilen der Lohnbuchung (SKR%s)", (kr, verrechnung) => {
    const gelesen = lohnbueroDatev(stapel(kr, KONTEN[kr], verrechnung), "SKR04");
    expect(gelesen).toMatchObject({ kontenrahmen: `SKR${kr}`, bezeichnung: "Lohn 11/2026", hinweise: [] });
    expect(gelesen.monate.map((m) => m.monat)).toEqual(["2026-11"]);
    const { zeilen, offen } = lohnbueroAusImport(gelesen.monate[0]!.posten, {}, gelesen.kontenrahmen);
    expect(offen).toEqual([]);
    expect(zeilen.map((z) => [z.art, z.betrag, z.text ?? null, z.kost1])).toEqual([
      ["gehaelter", 408_000, null, "Büro"],
      ["sozial", 86_400, null, "Büro"],
      ["lohnsteuer", 61_200, null, null],
      ["sozialversicherung", 100_000, "AOK", null],
      ["sozialversicherung", 71_800, "Barmer", null],
      ["netto", 203_400, null, null],
      ["sachbezugKfz", 58_000, null, null],
    ]);
    expect(lohnbueroSummen(zeilen).differenz).toBe(0);
  });

  it("rechnet mit aufgehobener Automatik und eigener Umsatzsteuerzeile gleich", () => {
    const datei = bytes([
      KOPF("04"),
      SPALTEN,
      `580,00;S;EUR;6020;3790;;3011;"Gehälter";`,
      `487,39;H;EUR;4947;3790;40;3011;"Kfz";`,
      `92,61;H;EUR;3806;3790;;3011;"USt Kfz";`,
    ]);
    const { zeilen } = lohnbueroAusImport(lohnbueroDatev(datei, "SKR04").monate[0]!.posten, {}, "SKR04");
    expect(zeilen).toMatchObject([
      { art: "gehaelter", betrag: 58_000 },
      { art: "sachbezugKfz", betrag: 58_000 },
    ]);
  });

  it("kürzt längere Sachkonten und trennt die Monate", () => {
    const datei = bytes([KOPF("03", 6), SPALTEN, `100,00;S;EUR;412000;174000;;3110;"Oktober";`, `200,00;S;EUR;412000;174000;;3011;"November";`]);
    const { monate } = lohnbueroDatev(datei, "SKR03");
    expect(monate.map((m) => [m.monat, m.posten.map((p) => [p.konto, p.saldo])])).toEqual([
      [
        "2026-10",
        [
          ["4120", 10_000],
          ["1740", -10_000],
        ],
      ],
      [
        "2026-11",
        [
          ["4120", 20_000],
          ["1740", -20_000],
        ],
      ],
    ]);
  });
});

function csv(zeilen: string[]) {
  const gelesen = lohnbueroCsvTabelle(bytes(zeilen));
  if (!gelesen.ok) throw new Error(gelesen.error);
  const mapping = lohnbueroCsvVorschlag(gelesen.table.header);
  return { table: gelesen.table, mapping, ergebnis: () => lohnbueroCsv(gelesen.table, mapping, "SKR03") };
}

describe("CSV eines Lohnbüros", () => {
  it("überspringt Titel und Summen und liest Soll und Haben", () => {
    const { ergebnis } = csv([
      "Buchungsbeleg November 2026;;;",
      "Konto;Bezeichnung;Soll;Haben",
      "4120;Gehälter;3.500,00;",
      "4130;Gesetzliche soziale Aufwendungen;720,00;",
      "1741;Lohnsteuer;;480,00",
      "1742;AOK;;1.440,00",
      "1740;Nettolöhne;;2.300,00",
      "Summe;;4.220,00;4.220,00",
    ]);
    expect(ergebnis().posten.map((p) => [p.konto, p.saldo])).toEqual([
      ["4120", 350_000],
      ["4130", 72_000],
      ["1741", -48_000],
      ["1742", -144_000],
      ["1740", -230_000],
    ]);
  });

  it("hält einen Beitrag nicht für eine Summe und nennt, was es überspringt", () => {
    const { ergebnis } = csv([
      "Bezeichnung;Soll;Haben",
      "Gehälter;3.500,00;",
      "Gesamtsozialversicherungsbeitrag;;1.440,00",
      "Gesamt-SV-Beitrag Barmer;;60,00",
      "Gesamt;3.500,00;1.500,00",
      "Summe Haben:;;1.500,00",
    ]);
    const { posten, hinweise } = ergebnis();
    expect(posten.map((p) => [p.bezeichnung, p.saldo])).toEqual([
      ["Gehälter", 350_000],
      ["Gesamtsozialversicherungsbeitrag", -144_000],
      ["Gesamt-SV-Beitrag Barmer", -6_000],
    ]);
    expect(hinweise).toEqual(["Als Summe übersprungen: „Gesamt“, „Summe Haben:“."]);
  });

  it("liest einen Betrag mit Kennzeichen und Gegenkonto", () => {
    const { ergebnis } = csv(["Umsatz,S/H,Konto,Gegenkonto,Buchungstext", "3500.00,S,412000,174000,Gehalt", "480.00,H,174100,174000,Lohnsteuer"]);
    expect(ergebnis().posten.map((p) => [p.konto, p.saldo])).toEqual([
      ["4120", 350_000],
      ["1740", -302_000],
      ["1741", -48_000],
    ]);
  });

  it("kommt ohne Kopfzeile und ohne Kontonummern aus", () => {
    const { table, mapping } = csv(["Gehälter;3.500,00 S", "Auszahlung;3.500,00 H"]);
    expect(table.header).toEqual(["Spalte 1", "Spalte 2"]);
    expect(lohnbueroCsvFehlt(mapping)).toBe("Wähle die Spalte mit dem Konto oder der Bezeichnung.");
    const gewaehlt = { bezeichnung: 0, betrag: 1 };
    expect(lohnbueroCsvFehlt(gewaehlt)).toBeNull();
    const { posten } = lohnbueroCsv(table, gewaehlt, "SKR03");
    expect(lohnbueroAusImport(posten, {}, "SKR03").zeilen).toMatchObject([
      { art: "gehaelter", betrag: 350_000 },
      { art: "netto", betrag: 350_000 },
    ]);
  });

  it("nennt Zeilen ohne lesbaren Betrag", () => {
    const { ergebnis } = csv(["Konto;Bezeichnung;Betrag;S/H", "4120;Gehälter;viel;S", "4130;Sozial;1,00;X"]);
    expect(ergebnis()).toEqual({ posten: [], hinweise: ["Kein lesbarer Betrag in den Zeilen 2, 3; dort übernommen ist nichts."] });
  });
});
