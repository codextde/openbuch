import { describe, expect, it } from "vitest";
import { type DlsFahrt, dlsFahrtenbuch, type DlsFahrzeug, dlsFelder } from "./dls-fahrtenbuch.ts";

const fahrt = (id: string, werte: Partial<DlsFahrt> = {}): DlsFahrt => ({
  id,
  kind: "betrieblich",
  startDate: "2027-03-01",
  endDate: "2027-03-01",
  startKm: 10_000,
  endKm: 10_080,
  destination: "Beispielstadt",
  detour: "",
  purpose: "Angebot vorgestellt",
  partner: "Muster GmbH",
  erfasst: { tag: "2027-03-02", zeit: "08:15:00" },
  storniert: null,
  ...werte,
});

const wagen = (fahrten: DlsFahrt[], werte: Partial<DlsFahrzeug> = {}): DlsFahrzeug => ({
  fahrer: {
    personalnummer: "7",
    vorname: "Erika",
    nachname: "Beispiel",
    steuerId: "00000000000",
    geburtsdatum: "1990-05-04",
    strasse: "Musterweg 1",
    plz: "12345",
    ort: "Musterstadt",
    eintritt: "2027-02-01",
  },
  fin: "WXX00000000000001",
  kennzeichen: "XX-AB 1",
  modell: "Kombi",
  fahrzeugart: "",
  kraftstoffcode: "0004",
  erstzulassung: null,
  besitzAb: "2027-01-15",
  anschaffung: "leasing",
  listenpreis: 42_500_00,
  akku: "",
  reichweite: null,
  co2: 0,
  fahrten,
  ...werte,
});

const jahr = (fahrzeuge: DlsFahrzeug[]) =>
  dlsFahrtenbuch({
    jahr: 2027,
    software: { hersteller: "Test", name: "OpenBuch", version: "1.0" },
    firma: { name: "Test; GmbH", strasse: "Hauptstr. 1", plz: "12345", ort: "Musterstadt", steuernummer: "1", lohnsteuernummer: "1" },
    fahrzeuge,
  });

/** Datensätze einer Datei ohne Kopfzeile, je Feldname ein Wert; die Werte im Test enthalten kein Semikolon */
function saetze(dateien: ReturnType<typeof jahr>, name: string): Record<string, string>[] {
  const [kopf = "", ...zeilen] = (dateien.find((d) => d.datei === name)?.csv ?? "").trimEnd().split("\r\n");
  const felder = kopf.split(";");
  return zeilen.map((zeile) => Object.fromEntries(zeile.split(";").map((wert, i) => [felder[i], wert])));
}

describe("Fahrtenbuch der Digitalen LohnSchnittstelle 2027.1", () => {
  it("schreibt die sieben Dateien mit allen Feldern in der vorgeschriebenen Reihenfolge", () => {
    const dateien = jahr([wagen([fahrt("a")])]);
    expect(dateien.map(({ datei }) => [datei, dlsFelder(datei).length])).toEqual([
      ["FB_Programminfo", 10],
      ["FB_Firmenstammdaten", 7],
      ["FB_Fahrerstammdaten", 20],
      ["FB_Fahrzeugstammdaten", 18],
      ["FB_Bewegungsdaten", 36],
      ["FB_Fahrzeugkosten", 14],
      ["FB_Tankdaten", 13],
    ]);
    for (const { datei, csv } of dateien) {
      expect(csv.split("\r\n")[0]).toBe(
        dlsFelder(datei)
          .map((f) => f.name)
          .join(";"),
      );
      expect(csv.endsWith("\r\n")).toBe(true);
    }
    expect(saetze(dateien, "FB_Fahrzeugkosten")).toEqual([]);
    expect(saetze(dateien, "FB_Tankdaten")).toEqual([]);
  });

  it("schreibt Daten deutsch, leere Daten als 00.00.0000 und Kilometer mit drei Nachkommastellen", () => {
    const dateien = jahr([wagen([fahrt("a", { startDate: "2026-12-31", endDate: "2027-01-01", kind: "betriebsstaette", detour: "Baustelle" })])]);
    expect(saetze(dateien, "FB_Fahrzeugstammdaten")).toMatchObject([
      { FB_EZ_Dat: "00.00.0000", FB_Ansch_Dat: "15.01.2027", FB_Ansch_Art: "2", FB_BLP: "42500,00", FB_Akku_RW: "", FB_CO2_Emission: "0" },
    ]);
    expect(saetze(dateien, "FB_Fahrerstammdaten")).toMatchObject([{ FB_Fahrer_ID: "7", FB_Guelt_Dat: "01.02.2027", FB_Geb_Dat: "04.05.1990" }]);
    expect(saetze(dateien, "FB_Bewegungsdaten")).toMatchObject([
      {
        FB_Fahrt_ID: "a",
        FB_Jahr_Beg: "2026",
        FB_Jahr_Ende: "2027",
        FB_Start_Dat: "31.12.2026",
        FB_Art_Fahrt: "3",
        FB_Fahrt_km: "80,000",
        FB_Aend_Dat: "00.00.0000",
        FB_Festschr_Dat: "02.03.2027",
        FB_Bermerkung: "Umweg: Baustelle",
      },
    ]);
  });

  it("lässt eine stornierte Fahrt stehen und schreibt das Storno als zweiten Datensatz ohne Kilometer", () => {
    const storno = fahrt("b", { storniert: "a", erfasst: { tag: "2027-03-05", zeit: "17:30:09" } });
    expect(saetze(jahr([wagen([fahrt("a"), storno])]), "FB_Bewegungsdaten")).toMatchObject([
      { FB_Fahrt_ID: "a", FB_Fahrt_km: "80,000", FB_Aend_Zeit: "" },
      { FB_Fahrt_ID: "a", FB_Fahrt_km: "0,000", FB_Aend_Dat: "05.03.2027", FB_Aend_Zeit: "17:30:09", FB_Bermerkung: "Storniert, zählt nicht mit" },
    ]);
  });

  it("führt einen reinen Kilometerstand mit null Kilometern und ohne Art der Fahrt", () => {
    expect(saetze(jahr([wagen([fahrt("s", { kind: "stand", endKm: 10_000 })])]), "FB_Bewegungsdaten")).toMatchObject([
      { FB_Art_Fahrt: "", FB_Fahrt_km: "0,000", FB_Tacho_man: "10000,000", FB_Bermerkung: "Kilometerstand, keine Fahrt" },
    ]);
  });

  it("nennt einen Fahrer mit zwei Wagen einmal, quotet Trennzeichen und lässt keine Formel durch", () => {
    const dateien = jahr([wagen([fahrt("a", { purpose: '=1+1\n"x"' })]), wagen([fahrt("b")], { fin: "WXX00000000000002" })]);
    expect(saetze(dateien, "FB_Fahrerstammdaten")).toHaveLength(1);
    expect(dateien.find((d) => d.datei === "FB_Firmenstammdaten")?.csv).toContain(';"Test; GmbH";');
    expect(dateien.find((d) => d.datei === "FB_Bewegungsdaten")?.csv).toContain(`;"'=1+1 ""x""";`);
  });
});
