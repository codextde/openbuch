import type { Abschnitt } from "@haben/core";
import { describe, expect, it } from "vitest";
import { buildGewStXml, type GewStXmlInput } from "../gewst.ts";
import { KAPESTA_JAHRE } from "../kapesta.ts";
import { buildKstXml, type KstXmlInput } from "../kst.ts";
import { gewstPortalliste, kapestPortalliste, kstPortalliste } from "./portalliste.ts";

const umschlag = {
  steuernummer13: "2893081508152",
  bundesland: "BW",
  absender: { name: "Nordlicht & Söhne GmbH", strasse: "Hauptstraße 1", plz: "70173", ort: "Stuttgart" },
  produktVersion: "0.1.0",
};
const person = { strasse: "Weg 1", plzOrt: "70173 Stuttgart", beteiligung: 1_250_000, anteil: 5_000, geaendert: false };
const kst: Omit<KstXmlInput, "herstellerId" | "test"> = {
  ...umschlag,
  year: 2025,
  rechtsform: "gmbh",
  sitz: "Stuttgart",
  anteilseigner: [
    { ...person, name: "Erika", idnr: "12345678911" },
    { ...person, name: "Max", idnr: "98765432106", geaendert: true, seit: "2025-04-01" },
  ],
  jahresergebnis: 300_000_000,
  iab: { iabAbzug: 1_000_000, iabHinzurechnungVorjahr: 200_000, iabHinzurechnungVorZweiJahren: 300_000, iabHinzurechnungVorDreiJahren: 400_000 },
  hinzurechnungen: { kst: 100_000, soli: 5_500, kapest: 1_000, gewst: 90_000, sonstige: 30_000 },
  verlustvortrag: 500_000_000,
  verlustruecktrag: 0,
  einlagekonto: 5_000_000,
  leistungen: [
    { beschluss: "2025-03-01", abfluss: "2025-03-02", brutto: 2_000_000, ausEinlagekonto: 100_000 },
    { beschluss: "2025-09-01", abfluss: "2025-09-02", brutto: 1_000_000, ausEinlagekonto: 0 },
  ],
  eigenkapital: 10_000_000,
  nennkapital: 2_500_000,
  vertraege: [{ art: "Anstellungsvertrag", datum: "2024-01-01", partner: "Erika", verguetung: 6_000_000 }],
};
const gewst: Omit<GewStXmlInput, "herstellerId" | "test"> = {
  ...umschlag,
  year: 2025,
  rechtsform: "ug",
  gegenstand: "Softwareentwicklung",
  betriebsstaette: { plz: "70173", ort: "Stuttgart" },
  gewinn: -1_234_567,
  hinzurechnungen: { zinsen: 10_000, renten: 20_000, stilleGesellschafter: 30_000, beweglich: 40_000, elektro: 50_000, unbeweglich: 60_000, rechte: 70_000 },
  rechteBeschraenktStpfl: 0,
  grundsteuer: 12_345,
  verlustvortrag: 500_001,
};

const wert = (liste: Abschnitt[], titel: string, feld: string) => liste.find((a) => a.titel === titel)?.felder.find((f) => f.name === feld)?.wert;
const zahl = (liste: Abschnitt[]) => liste.reduce((n, a) => n + a.felder.length, 0);
/** Zahl der Felder, die an ELSTER gingen, ohne den Vorsatz */
const kennungen = (xml: string) => xml.slice(0, xml.indexOf("<Vorsatz>")).match(/<E\d{7}>[^<]+</g)?.length;

const ausschuettung = (beschluss: string): Parameters<typeof kapestPortalliste>[0] => ({
  steuernummer13: umschlag.steuernummer13,
  bundesland: "BW",
  schuldner: { name: "Nordlicht GmbH", strasse: "Hauptstraße 12a", plz: "70173", ort: "Stuttgart" },
  ertrag: 1_000_000,
  kapest: 245_098,
  soli: 13_480,
  kirchensteuer: [{ religionsschluessel: "026300", betrag: 19_607 }],
  beschluss: { datum: beschluss, betrag: 1_000_000 },
  produktVersion: "0.1.0",
});

describe("Ausfülllisten für Mein ELSTER", () => {
  it("nennt keine Zeilennummern und in jedem Abschnitt jedes Feld nur einmal", () => {
    // Mit Verlustabzug über dem Sockel und mehreren Leistungen stehen alle Zwischensummen darin
    const listen = [kstPortalliste(kst), kstPortalliste({ ...kst, year: 2026 }), gewstPortalliste(gewst), kapestPortalliste(ausschuettung("2026-06-15"))];
    for (const { felder } of listen.flat()) {
      const namen = felder.map((f) => f.name);
      expect(namen.filter((name) => /Zeile/.test(name))).toEqual([]);
      expect(new Set(namen).size).toBe(namen.length);
    }
  });

  // Dieselben Felder prüft ERiC für jedes dieser Jahre (eric-kapesta.test.ts)
  it("Kapitalertragsteuer: 2025, 2026 und 2027 mit denselben Feldern", () => {
    const namen = (jahr: number) => kapestPortalliste(ausschuettung(`${jahr}-06-15`)).flatMap((a) => a.felder.map((f) => f.name));
    expect(KAPESTA_JAHRE.map(namen)).toEqual([namen(2026), namen(2026), namen(2026)]);
  });

  it("Körperschaftsteuer: jedes gesendete Feld mit eigenem Namen und lesbarem Wert", () => {
    const liste = kstPortalliste(kst);
    const xml = buildKstXml({ ...kst, herstellerId: "12345", test: true });
    expect(zahl(liste)).toBe(kennungen(xml));
    expect(liste.map((a) => a.titel)).toEqual([
      "Hauptvordruck KSt 1",
      "Hauptvordruck KSt 1: Anteilseigner 1",
      "Hauptvordruck KSt 1: Anteilseigner 2",
      "Anlage GK",
      "Anlage ZVE",
      "Anlage Verluste",
      "Anlage WA",
      "Anlage WA: Vertrag 1",
      "Anlage KSt 1 F",
      "Anlage KSt 1 F: Leistung 1",
      "Anlage KSt 1 F: Leistung 2",
    ]);
    expect(wert(liste, "Hauptvordruck KSt 1", "Bezeichnung der Körperschaft")).toBe("Nordlicht & Söhne GmbH");
    expect(wert(liste, "Hauptvordruck KSt 1", "Rechtsform")).toBe("GmbH");
    expect(wert(liste, "Hauptvordruck KSt 1: Anteilseigner 1", "Angaben gegenüber dem Vorjahr geändert")).toBe("Nein");
    expect(wert(liste, "Hauptvordruck KSt 1: Anteilseigner 2", "Besitzdauer von")).toBe("01.04.2025");
    expect(wert(liste, "Anlage GK", "Jahresüberschuss oder Jahresfehlbetrag")).toBe("3000000");
    expect(wert(liste, "Anlage WA: Vertrag 1", "Höhe der Vergütung")).toBe("60000");
  });

  it("Gewerbesteuer: Verlust mit Vorzeichen, Kürzung und Vortrag auf volle Euro", () => {
    const liste = gewstPortalliste(gewst);
    expect(zahl(liste)).toBe(kennungen(buildGewStXml({ ...gewst, herstellerId: "12345", test: true })));
    expect(wert(liste, "Hauptvordruck GewSt 1 A", "Rechtsform")).toBe("UG (haftungsbeschränkt)");
    expect(wert(liste, "Hauptvordruck GewSt 1 A", "Gewinn aus Gewerbebetrieb")).toBe("-12346");
    expect(wert(liste, "Hauptvordruck GewSt 1 A", "Als Betriebsausgabe erfasste Grundsteuer")).toBe("124");
    expect(wert(liste, "Hauptvordruck GewSt 1 A", "Vortragsfähiger Gewerbeverlust des Vorjahres")).toBe("5001");
  });

  it("Kapitalertragsteuer: Zufluss, Steuern mit Cent, Kirchensteuer je Religionsschlüssel", () => {
    const liste = kapestPortalliste(ausschuettung("2026-06-15"));
    expect(liste.map((a) => a.titel)).toEqual(["Kapitalertragsteuer-Anmeldung", "Kirchensteuer"]);
    expect(wert(liste, "Kapitalertragsteuer-Anmeldung", "Zeitpunkt der Anmeldung (Zufluss)")).toBe("16.06.2026");
    expect(wert(liste, "Kapitalertragsteuer-Anmeldung", "Kapitalertragsteuer")).toBe("2450,98");
    expect(wert(liste, "Kapitalertragsteuer-Anmeldung", "Tag nach der Beschlussfassung")).toBe("16.06.2026");
    expect(liste[1]!.felder).toEqual([
      { name: "Religionsschlüssel 026300", wert: "196,07" },
      { name: "Kirchensteuer gesamt", wert: "196,07" },
    ]);
  });
});
