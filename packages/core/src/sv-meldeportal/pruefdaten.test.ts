import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { lohnposten, LOHNARTEN } from "../lohnarten.ts";
import { beitragsabrechnungBericht } from "./beitragsabrechnung.ts";
import { type PruefAbrechnung, pruefdaten } from "./pruefdaten.ts";

const stammdaten: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3_000_00,
  eintritt: "2026-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

/** Echte Abrechnung für Mai 2026 */
function abrechnung(nummer: string, werte: Partial<LohnStammdaten> = {}, weiteres: Partial<PruefAbrechnung> = {}): PruefAbrechnung {
  const s = { ...stammdaten, ...werte };
  const r = lohnabrechnung({ jahr: 2026, monat: 5, stammdaten: s, bundesland: "NI" });
  if (!r.ok) throw new Error(r.meldung);
  const minijob = s.art === "minijob";
  return {
    ...r,
    employeeId: nummer,
    jahr: 2026,
    monat: 5,
    zahltag: "2026-05-29",
    festgeschrieben: "2026-05-27T08:00:00.000Z",
    storniert: null,
    anmeldung: { year: 2026, zeitraum: 5 },
    pauschsteuer: r.sv.pauschsteuer,
    stammdaten: s,
    person: {
      personalnummer: nummer,
      steuerId: "",
      vorname: "Erika",
      nachname: `Beispiel${nummer}`,
      geburtsname: "",
      titel: "",
      strasse: "Musterweg 1",
      plz: "12345",
      ort: "Musterstadt",
      geburtsdatum: "1990-05-04",
      iban: "",
      beschaeftigungen: [{ eintritt: s.eintritt, austritt: s.austritt }],
      wochenstunden: 40_00,
      elstamAbruf: null,
      svNummer: "",
      personengruppe: minijob ? "109" : "101",
      beitragsgruppen: minijob ? "6100" : "1111",
      taetigkeitsschluessel: "",
      krankenkasse: minijob ? "" : "Musterkasse",
      krankenkasseBetriebsnummer: minijob ? "" : "12345679",
      staatsangehoerigkeit: "",
    },
    ...weiteres,
  };
}

const daten = (abrechnungen: PruefAbrechnung[]) => ({
  jahr: 2026,
  arbeitgeber: { name: "Test GmbH", strasse: "", plz: "", ort: "", betriebsnummer: "12345678", uvBetriebsnummer: "", uvUnternehmensnummer: "" },
  abrechnungen,
  fehlzeiten: new Map([["1", [{ art: "elternzeit" as const, von: "2026-11-01", bis: null }]]]),
  unfallversicherung: [],
  eigene: new Map(),
});

const zeilen = (abrechnungen: PruefAbrechnung[], datei: string, felder: string[]) => {
  const [kopf = "", ...rest] = pruefdaten(daten(abrechnungen))
    .find((t) => t.datei === datei)!
    .csv.replace("\ufeff", "")
    .trimEnd()
    .split("\r\n");
  const namen = kopf.split(";");
  return rest.map((z) => felder.map((f) => z.split(";")[namen.indexOf(f)]).join(" "));
};

describe("Prüfdaten für die Rentenversicherung", () => {
  it("führt die Beschäftigten je Einzugsstelle mit Tagen, Entgelt und Beiträgen (§ 9 Abs. 1 BVV)", () => {
    const beschaeftigt = abrechnung("1");
    const minijob = abrechnung("2", { art: "minijob", monatsgehalt: 500_00 });
    // 14,6 % und 2,9 % aus 3.000 €, je zur Hälfte
    expect(beschaeftigt.sv).toMatchObject({ kv: { ag: 219_00, an: 219_00 }, kvZusatz: { ag: 43_50, an: 43_50 }, rv: { ag: 279_00, an: 279_00 } });
    expect(
      zeilen([minijob, beschaeftigt], "Beitragsabrechnung.csv", ["Betriebsnummer", "Name", "Beitragsgruppen", "SV-Tage", "KV Arbeitgeber", "RV Arbeitnehmer"]),
    ).toEqual(["12345679 Beispiel1, Erika 1111 30 219,00 279,00", "98000006 Beispiel2, Erika 6100 30 65,00 18,00"]);
  });

  it("kennzeichnet Berichtigungen und zählt Storniertes nicht mit (§ 9 Abs. 1 Satz 3 BVV)", () => {
    const alt = abrechnung("1", {}, { storniert: "2026-06-10" });
    const neu = abrechnung("1", { monatsgehalt: 3_200_00 }, { festgeschrieben: "2026-06-10T09:00:00.000Z" });
    expect(zeilen([alt, neu], "Beitragsabrechnung.csv", ["Stand", "Arbeitsentgelt"])).toEqual(["Storniert, gilt nicht 3000,00", "Berichtigung 3200,00"]);
    // euBP: Korrektur mit den vollen Beträgen (Verfahrensbeschreibung 4.9.4.7)
    expect(zeilen([alt, neu], "DSLA-Abrechnungen.csv", ["KENNZART", "KMIN", "GESBRUTTO"])).toEqual(["E 5 3000,00", "K 6 3200,00"]);
    const { tabellen } = beitragsabrechnungBericht(daten([alt, neu]), "2026-12-31");
    expect(tabellen).toHaveLength(1);
    expect(tabellen[0]!.zeilen.at(-1)!.zellen[3]).toBe(3_200_00);
  });

  it("nennt eine Einmalzahlung getrennt und die Stammdaten nur bei Änderungen", () => {
    const praemie = lohnposten("praemie", LOHNARTEN.praemie, { betrag: 1_000_00, menge: null, satz: null }, null);
    if (!praemie.ok) throw new Error(praemie.meldung);
    const beitragspflichtig = { kv: 12_000_00, pv: 12_000_00, rvAv: 12_000_00 };
    const r = lohnabrechnung({
      jahr: 2026,
      monat: 5,
      stammdaten,
      bundesland: "NI",
      posten: [praemie.posten],
      jahresstand: { svTage: 120, arbeitslohn: 12_000_00, freibetrag: 0, hinzurechnung: 0, beitragspflichtig, einmalig: 0 },
    });
    if (!r.ok) throw new Error(r.meldung);
    const mai = abrechnung("1", {}, r);
    const juni = abrechnung("1", {}, { monat: 6 });
    expect(zeilen([mai, juni], "DSLA-Abrechnungen.csv", ["KM", "KVBRUTTO", "KVBRUTTOEGA", "RVBRUTTOEGA"])).toEqual([
      "5 3000,00 1000,00 1000,00",
      "6 3000,00 0,00 0,00",
    ]);
    expect(zeilen([mai, juni], "DSAN-Personen.csv", ["GLTAB", "NAME", "AZWOECH", "KENNZELT"])).toEqual(["01.05.2026 Beispiel1 40,00 J"]);
    expect(zeilen([mai, juni], "DBFZ-Fehlzeiten.csv", ["FZNAME", "Von", "Bis"])).toEqual(["Elternzeit 01.11.2026 "]);
  });
});
