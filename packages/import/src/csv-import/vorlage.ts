import { toCsv } from "@haben/core";
import { ARTICLE_FIELDS } from "./articles.ts";
import { ASSET_FIELDS } from "./assets.ts";
import { CONTACT_FIELDS } from "./contacts.ts";
import type { CsvImportKind } from "./index.ts";
import { KONTAKT_SPALTEN } from "./kontakt-felder.ts";
import type { ImportField } from "./mapping.ts";
import { EMPLOYEE_FIELDS } from "./mitarbeiter.ts";

/*
 * Tabelle zum Ausfüllen je Art: in jeder Spalte ein Feld des Imports unter seinem Namen, den der Import beim Einlesen
 * wiedererkennt. Auf Wunsch mit Beispielzeilen, an denen man sieht, wie die Angaben aussehen. Alle Daten sind erfunden.
 */

const spalten = <F extends ImportField>(felder: readonly F[], keys: readonly string[] = felder.map((f) => f.key)) =>
  keys.map((key) => felder.find((f) => f.key === key)!);

const SPALTEN: Record<CsvImportKind, readonly ImportField[]> = {
  kontakte: spalten(CONTACT_FIELDS, KONTAKT_SPALTEN),
  artikel: spalten(ARTICLE_FIELDS),
  anlagen: spalten(ASSET_FIELDS),
  mitarbeiter: spalten(EMPLOYEE_FIELDS),
};

const BEISPIELE: Record<CsvImportKind, Record<string, string>[]> = {
  kontakte: [
    {
      kundennummer: "10001",
      rolle: "Kunde",
      firma: "Bootsbau Elbe GmbH",
      adresszusatz: "Halle 3",
      strasse: "Werftweg 12",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "info@bootsbau-elbe.example",
      telefon: "040 123450",
      mobil: "0151 1234500",
      webseite: "www.bootsbau-elbe.example",
      ustId: "DE129273398",
      iban: "DE02120300000000202051",
      bic: "BYLADEM1001",
      kontoinhaber: "Bootsbau Elbe GmbH",
      bankname: "Hausbank",
      zahlungsziel: "14",
      lieferName: "Bootsbau Elbe, Lager",
      lieferStrasse: "Kaistraße 4",
      lieferPlz: "21107",
      lieferOrt: "Hamburg",
      lieferLand: "DE",
      tags: "Stammkunde, Messe",
      notiz: "Liefert nur bis 15 Uhr an",
      apAnrede: "Frau",
      apVorname: "Jule",
      apNachname: "Petersen",
      apFunktion: "Einkauf",
      apTelefon: "040 123451",
      apEmail: "petersen@bootsbau-elbe.example",
    },
    { kundennummer: "10001", firma: "Bootsbau Elbe GmbH", apAnrede: "Herr", apVorname: "Timo", apNachname: "Lorenz", apFunktion: "Buchhaltung" },
    {
      kundennummer: "10002",
      rolle: "Kunde",
      anrede: "Herr",
      titel: "Dr.",
      vorname: "Emil",
      nachname: "Sommer",
      strasse: "Gartenweg 5",
      plz: "93047",
      ort: "Regensburg",
      land: "DE",
      email: "emil.sommer@beispiel.example",
    },
    {
      lieferantennummer: "70001",
      rolle: "Lieferant",
      firma: "Papierhaus Kern",
      strasse: "Marktplatz 1",
      plz: "1010",
      ort: "Wien",
      land: "AT",
      steuernummer: "12/345/67890",
    },
  ],
  artikel: [
    { number: "B-100", description: "Beratung", detail: "Nach Aufwand, je angefangene Viertelstunde", unit: "Std.", netPrice: "95,00", taxRate: "19" },
    {
      number: "S-200",
      description: "Schulung vor Ort",
      descriptionEn: "On-site training",
      unit: "Tag",
      netPrice: "1.250,00",
      taxRate: "19",
      note: "Höchstens 12 Personen",
    },
    { number: "H-300", description: "Handbuch", unit: "Stk.", grossPrice: "24,90", taxRate: "7" },
  ],
  anlagen: [
    { name: "Lieferwagen", kind: "Fahrzeug", method: "linear", acquisitionDate: "15.03.2024", cost: "36.000,00", usefulLifeYears: "6", bookValue: "25.000,00" },
    { name: "Notebook", kind: "Computer", method: "digital", acquisitionDate: "02.09.2025", cost: "1.450,00", accumulated: "1.450,00", note: "Inventar 17" },
  ],
  mitarbeiter: [
    {
      personalnummer: "1",
      vorname: "Nele",
      nachname: "Hansen",
      geburtsdatum: "12.04.1988",
      strasse: "Gartenweg 5",
      plz: "28195",
      ort: "Bremen",
      eintritt: "01.03.2021",
      monatsgehalt: "3.450,00",
      wochenstunden: "40",
      urlaubstage: "30",
      steuerId: "47291830467",
      steuerklasse: "1",
      konfession: "ev",
      svNummer: "12120488H123",
      personengruppe: "101",
      beitragsgruppen: "1111",
      taetigkeitsschluessel: "713020111",
      krankenkasse: "Techniker Krankenkasse",
      krankenkasseBetriebsnummer: "15027365",
      kinder: "1",
      elternteil: "ja",
      iban: "DE02120300000000202051",
    },
    {
      personalnummer: "2",
      vorname: "Aron",
      nachname: "Lind",
      geburtsdatum: "03.09.1999",
      eintritt: "15.09.2024",
      art: "Minijob",
      stundenlohn: "15,00",
      wochenstunden: "8",
      personengruppe: "109",
      beitragsgruppen: "6100",
    },
  ],
};

export function importVorlage(kind: CsvImportKind, mitBeispiel: boolean): string {
  const felder = SPALTEN[kind];
  const zeilen = mitBeispiel ? BEISPIELE[kind].map((beispiel) => felder.map((f) => beispiel[f.key] ?? "")) : [];
  return toCsv([felder.map((f) => f.label), ...zeilen]);
}
