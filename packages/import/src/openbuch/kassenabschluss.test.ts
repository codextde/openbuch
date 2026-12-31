import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { KASSENVORLAGE, leseKassendatei } from "./kassenabschluss.ts";

const nie = () => false;
const immer = () => true;
const ID = "K1;2026-10-05T22:10:00+02:00";
const SATZ = (nr: number, typ: string, schluessel: string, brutto: string, zeit = ID) => `${zeit};${nr};${typ};;0;${schluessel};${brutto};0,00000;0,00000`;

/** Summe der Beträge am Ende jeder Zeile, wie sie die Kasse schreibt */
const summeAus = (zeilen: string[], feld: number) => {
  const cent = zeilen.reduce((summe, zeile) => summe + Math.round(Number(zeile.split(";")[feld]!.replaceAll(".", "").replace(",", ".")) * 100), 0);
  return (cent / 100).toFixed(2).replace(".", ",");
};

interface Teile {
  kopf?: string[];
  faelle: string[];
  zahlungen?: string[];
  waehrung?: string;
}

/** Die Dateien eines Exports aus dem Abschlussmodul; ohne Zahlarten ist alles bar. Alle Angaben sind erfunden */
function dateien(teile: Teile, ordner = "") {
  const datei = (kopf: string, zeilen: string[]) => strToU8(`${[kopf, ...zeilen].join("\r\n")}\r\n`);
  return {
    [`${ordner}cashpointclosing.csv`]: datei("Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;Z_BUCHUNGSTAG;Z_SE_ZAHLUNGEN;Z_SE_BARZAHLUNGEN", teile.kopf ?? [`${ID};7;;;`]),
    [`${ordner}businesscases.csv`]: datei("Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;GV_TYP;GV_NAME;AGENTUR_ID;UST_SCHLUESSEL;Z_UMS_BRUTTO;Z_UMS_NETTO;Z_UST", teile.faelle),
    [`${ordner}payment.csv`]: datei(
      "Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;ZAHLART_TYP;ZAHLART_NAME;Z_ZAHLART_BETRAG",
      teile.zahlungen ?? [`${ID};7;Bar;Bar;${summeAus(teile.faelle, 7)}`],
    ),
    [`${ordner}vat.csv`]: datei("Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;UST_SCHLUESSEL;UST_SATZ;UST_BESCHR", [`${ID};7;1;19,00;Allgemein`, `${ID};7;2;7,00;Ermäßigt`]),
    [`${ordner}cashregister.csv`]: datei(
      "Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;KASSE_BRAND;KASSE_MODELL;KASSE_SERIENNR;KASSE_SW_BRAND;KASSE_SW_VERSION;KASSE_BASISWAEH_CODE",
      [`${ID};7;Musterkasse;M 1;SN-42;Kassenprogramm;3.1;${teile.waehrung ?? "EUR"}`],
    ),
    [`${ordner}tse.csv`]: datei("Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;TSE_ID;TSE_SERIAL", [`${ID};7;1;abc123`]),
    [`${ordner}transactions.csv`]: strToU8("wird nicht gelesen"),
  };
}
const dsfinvk = (teile: Teile) => zipSync(dateien(teile));

describe("Export nach DSFinV-K", () => {
  it("fasst Umsatz je Steuersatz, Karten, Trinkgeld und Entnahme zusammen", () => {
    const { abschluesse, geraete } = leseKassendatei(
      dsfinvk({
        faelle: [
          SATZ(7, "Anfangsbestand", "5", "150,00000"),
          SATZ(7, "Umsatz", "1", "1.190,00000"),
          SATZ(7, "Rabatt", "1", "-19,00000"),
          SATZ(7, "Umsatz", "2", "214,00000"),
          SATZ(7, "Pfand", "1", "1,19000"),
          SATZ(7, "TrinkgeldAN", "5", "20,00000"),
          SATZ(7, "TrinkgeldAN", "5", "-20,00000"),
          SATZ(7, "Privatentnahme", "5", "-50,00000"),
          SATZ(7, "Geldtransit", "5", "-300,00000"),
        ],
        zahlungen: [`${ID};7;Bar;Bar;336,19`, `${ID};7;ECKarte;Girocard;500,00`, `${ID};7;Kreditkarte;;350,00`],
      }),
      nie,
    );
    expect(abschluesse).toEqual([
      {
        kasse: "K1",
        zNummer: 7,
        datum: "2026-10-05",
        umsaetze: [
          { steuer: { behandlung: "regulaer", steuersatz: 1900 }, betrag: 117_219 },
          { steuer: { behandlung: "regulaer", steuersatz: 700 }, betrag: 21_400 },
        ],
        karten: [
          { zahlart: "Girocard", betrag: 50_000 },
          { zahlart: "Kreditkarte", betrag: 35_000 },
        ],
        trinkgeld: 2_000,
        trinkgeldAusgezahlt: true,
        privatentnahme: 5_000,
        probleme: [],
        hinweise: ["300,00 € zur Bank gebracht oder in den Tresor gelegt. Das bucht der Import nicht."],
      },
    ]);
    expect(geraete).toEqual([
      { kasse: "K1", hersteller: "Musterkasse", modell: "M 1", seriennummer: "SN-42", software: "Kassenprogramm 3.1", tse: ["abc123"] },
    ]);
  });

  it("nimmt den Buchungstag, sonst den Tag in deutscher Zeit", () => {
    const tag = (kopf: string) => leseKassendatei(dsfinvk({ kopf: [kopf], faelle: [], zahlungen: [] }), nie).abschluesse[0]!.datum;
    expect(tag("K1;2026-10-06T01:30:00+02:00;7;2026-10-05")).toBe("2026-10-05");
    expect(tag("K1;2026-10-05T22:30:00Z;7;")).toBe("2026-10-06");
    expect(tag("K1;2026-10-06T01:30:00+02:00;7;2026-10-05T00:00:00+02:00")).toBe("2026-10-05");
  });

  it.each(["05.10.2026", "2026-13-01", "2026-02-30", "20261005", "2026-10-05x", "2026-10-04T22:00:00Z"])(
    "sperrt den Tag, wenn der Buchungstag „%s“ unklar ist",
    (tag) => {
      const [abschluss] = leseKassendatei(dsfinvk({ kopf: [`K1;2026-10-06T01:30:00+02:00;7;${tag};;`], faelle: [], zahlungen: [] }), nie).abschluesse;
      expect(abschluss!.probleme[0]).toContain(`„${tag}“`);
    },
  );

  const TAG = [SATZ(7, "Umsatz", "1", "119,00000")];

  it("vergleicht den Umsatz mit den Zahlungen und mit den Summen am Abschluss", () => {
    const probleme = (teile: Teile) => leseKassendatei(dsfinvk(teile), nie).abschluesse[0]!.probleme;
    expect(probleme({ faelle: TAG, zahlungen: [`${ID};7;Bar;Bar;119,00`], kopf: [`${ID};7;;119,00;119,00`] })).toEqual([]);
    expect(probleme({ faelle: TAG, zahlungen: [`${ID};7;Bar;Bar;109,00`] })[0]).toContain("119,00 €");
    expect(probleme({ faelle: TAG, zahlungen: [`${ID};7;Bar;Bar;109,00`] })[0]).toContain("109,00 €");
    expect(probleme({ faelle: TAG, kopf: [`${ID};7;;129,00;`] })[0]).toContain("129,00 €");
    expect(probleme({ faelle: TAG, kopf: [`${ID};7;;119,00;100,00`] })[0]).toContain("100,00 €");
    expect(probleme({ faelle: TAG, kopf: [`${ID};7;;119.00;`] })[0]).toContain("kein Betrag");
  });

  it("sperrt Guthabenkarten und unbare Gutscheine wie Gutscheine", () => {
    const probleme = (typ: string, name: string) =>
      leseKassendatei(dsfinvk({ faelle: TAG, zahlungen: [`${ID};7;${typ};${name};119,00`] }), nie).abschluesse[0]!.probleme;
    expect(probleme("Guthabenkarte", "Kundenkarte")[0]).toContain("Guthabenkarte");
    expect(probleme("Unbar", "Gutschein")[0]).toContain("Gutschein");
    expect(probleme("Unbar", "Auf Rechnung")[0]).toContain("Rechnung");
    expect(probleme("Unbar", "PayPal")).toEqual([]);
  });

  it("nimmt aus mehreren Exporten in einem ZIP jeden Abschluss einmal und sperrt widersprüchliche", () => {
    const lies = (...exporte: Teile[]) => leseKassendatei(zipSync(Object.assign({}, ...exporte.map((e, i) => dateien(e, `${i}/`)))), nie).abschluesse;
    const doppelt = lies({ faelle: TAG }, { faelle: TAG });
    expect(doppelt).toEqual(lies({ faelle: TAG }));
    expect(doppelt).toMatchObject([{ zNummer: 7, probleme: [], umsaetze: [{ betrag: 11_900 }] }]);

    const anders = lies({ faelle: TAG }, { faelle: [SATZ(7, "Umsatz", "1", "219,00000")] });
    expect(anders).toHaveLength(1);
    expect(anders[0]!.probleme[0]).toContain("Z 7");
    const andererTag = "K1;2026-10-06T22:10:00+02:00";
    const zwei = lies(
      { faelle: TAG },
      { kopf: [`${andererTag};7;;;`], faelle: [SATZ(7, "Umsatz", "1", "119,00", andererTag)], zahlungen: [`${andererTag};7;Bar;Bar;119,00`] },
    );
    expect(zwei.map((a) => [a.datum, a.probleme.length])).toEqual([
      ["2026-10-05", 1],
      ["2026-10-06", 1],
    ]);
  });

  it("sperrt einen Abschluss, der in einem Export zweimal steht, und meldet Umsätze ohne Abschluss", () => {
    expect(leseKassendatei(dsfinvk({ kopf: [`${ID};7;;;`, `${ID};7;;;`], faelle: [...TAG, ...TAG] }), nie).abschluesse).toMatchObject([
      { zNummer: 7, probleme: [expect.stringContaining("zweimal")] },
    ]);
    expect(() => leseKassendatei(dsfinvk({ faelle: [...TAG, SATZ(8, "Umsatz", "1", "119,00")] }), nie)).toThrow("Z 8");
  });

  it.each([
    ["Gutscheine", [SATZ(7, "MehrzweckgutscheinKauf", "5", "50,00000")], "verkaufte Gutscheine (50,00 €)"],
    ["Anzahlungen", [SATZ(7, "Anzahlungseinstellung", "1", "50,00000")], "erhaltene Anzahlungen"],
    ["unbekannte Steuerschlüssel", [SATZ(7, "Umsatz", "3", "50,00000")], "Steuerschlüssel 3"],
    ["negative Tage", [SATZ(7, "Umsatz", "1", "-50,00000")], "negativ"],
    ["Punkt statt Komma", [SATZ(7, "Umsatz", "1", "119.00")], "kein Betrag"],
    ["Trinkgeld, das nur zum Teil ausgezahlt ist", [SATZ(7, "TrinkgeldAN", "5", "20,00"), SATZ(7, "TrinkgeldAN", "5", "-5,00")], "zum Teil"],
  ])("sperrt den Tag: %s", (_, faelle, grund) => {
    expect(leseKassendatei(dsfinvk({ faelle }), nie).abschluesse[0]!.probleme.join(" ")).toContain(grund);
  });

  it("sperrt fremde Währung und Tage ohne Zahlarten", () => {
    const faelle = [SATZ(7, "Umsatz", "1", "119,00")];
    expect(leseKassendatei(dsfinvk({ faelle, waehrung: "CHF" }), nie).abschluesse[0]!.probleme).toEqual(["Die Kasse rechnet in CHF, das Kassenbuch in Euro."]);
    expect(leseKassendatei(dsfinvk({ faelle, zahlungen: [`${ID};7;Keine;;119,00`] }), nie).abschluesse[0]!.probleme[0]).toContain("Zahlart „Keine“");
    expect(leseKassendatei(dsfinvk({ faelle, zahlungen: [] }), nie).abschluesse[0]!.probleme[0]).toContain("keine Zahlarten");
  });

  it("weist beim Kleinunternehmer Umsatz mit Umsatzsteuer zurück und nimmt den ohne", () => {
    const lies = (key: string) => leseKassendatei(dsfinvk({ faelle: [SATZ(7, "Umsatz", key, "50,00")] }), immer).abschluesse[0]!;
    expect(lies("1").probleme[0]).toContain("Kleinunternehmer");
    expect(lies("5")).toMatchObject({ probleme: [], umsaetze: [{ steuer: { behandlung: "kleinunternehmer", steuersatz: 0 }, betrag: 5_000 }] });
  });

  it("sagt, was am ZIP fehlt", () => {
    expect(() => leseKassendatei(zipSync({ "foo.csv": strToU8("a;b") }), nie)).toThrow("fehlen die Kassenabschlüsse");
    expect(() => leseKassendatei(new Uint8Array([0x50, 0x4b, 1, 2]), nie)).toThrow("lässt sich nicht lesen");
  });
});

describe("CSV-Tabelle", () => {
  const lies = (zeilen: string, klein = nie) => leseKassendatei(strToU8(KASSENVORLAGE + zeilen), klein).abschluesse;

  it("liest die ausgefüllte Vorlage", () => {
    expect(lies("31.12.2026;124;;1190,00;214,00;0,00;850,00;20,00\r\n")).toEqual([
      {
        kasse: "",
        zNummer: 124,
        datum: "2026-12-31",
        umsaetze: [
          { steuer: { behandlung: "regulaer", steuersatz: 1900 }, betrag: 119_000 },
          { steuer: { behandlung: "regulaer", steuersatz: 700 }, betrag: 21_400 },
        ],
        karten: [{ zahlart: "Karte", betrag: 85_000 }],
        trinkgeld: 2_000,
        trinkgeldAusgezahlt: true,
        privatentnahme: 0,
        probleme: [],
        hinweise: [],
      },
    ]);
  });

  it("nennt unlesbare Felder am Tag und eine leere oder fremde Tabelle als Ganzes", () => {
    const [tag] = lies("morgen;x;;1.19,00;;;;\r\n");
    expect(tag!.probleme).toEqual(["„morgen“ ist kein Tag.", "„x“ ist keine Z-Nummer.", "„1.19,00“ in „Umsatz 19 %“ ist kein Betrag ab 0."]);
    expect(lies("05.10.2026;1;;119,00;;;;\r\n", immer)[0]!.probleme[0]).toContain("Kleinunternehmer");
    expect(() => lies("")).toThrow("keinen Tag");
    expect(() => leseKassendatei(strToU8("Name;Ort\r\nA;B"), nie)).toThrow("Vorlage");
    expect(lies("30.02.2026;1;;119,00;;;;\r\n")[0]!.probleme).toEqual(["„30.02.2026“ ist kein Tag."]);
  });

  it("nennt Spalten, die es nicht kennt, und sperrt den Tag, an dem etwas darin steht", () => {
    const tage = (kopf: string, ...zeilen: string[]) => leseKassendatei(strToU8([kopf, ...zeilen].join("\r\n")), nie).abschluesse.map((a) => a.probleme);
    const [voll, leer] = tage("Datum;Z-Nummer;Umsatz 19 %;Umsatz 10,7 %", "05.10.2026;1;119,00;50,00", "06.10.2026;2;119,00;0,00");
    expect(voll![0]).toContain("„Umsatz 10,7 %“");
    expect(leer).toEqual([]);
    expect(tage("Datum;Z-Nummer;Umsatz 19 %;Brutto 19 %", "05.10.2026;1;119,00;50,00")[0]![0]).toContain("„Brutto 19 %“");
    expect(tage("Datum;Z-Nummer;Umsatz 19 %", "05.10.2026;1;119,00;50,00")[0]![0]).toContain("ohne Überschrift");
  });

  it("nimmt denselben Abschluss nur einmal und sperrt zwei Zeilen, die sich widersprechen", () => {
    expect(lies("05.10.2026;1;;119,00;;;;\r\n05.10.2026;1;;119,00;;;;\r\n")).toMatchObject([{ zNummer: 1, probleme: [] }]);
    expect(lies("05.10.2026;1;;119,00;;;;\r\n05.10.2026;1;;129,00;;;;\r\n").map((a) => a.probleme.length)).toEqual([1]);
    expect(lies("05.10.2026;;;119,00;;;;\r\n05.10.2026;;;119,00;;;;\r\n")[0]!.probleme[0]).toContain("ohne Z-Nummer");
    expect(lies("05.10.2026;1;A;119,00;;;;\r\n05.10.2026;1;B;119,00;;;;\r\n").flatMap((a) => a.probleme)).toEqual([]);
  });
});
