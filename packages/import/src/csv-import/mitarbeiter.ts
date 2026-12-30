import { type Beschaeftigungsart, type Cents, KONFESSIONEN, type Konfession } from "@haben/core";
import { type ColumnMapping, type ImportField, rowReader } from "./mapping.ts";
import { duplicateKey, type RowCandidate } from "./plan.ts";
import type { CsvTable } from "./read.ts";
import { type Parsed, parseImportAmount, parseImportDate } from "./values.ts";

/*
 * Mitarbeiter aus CSV, etwa beim Umstieg von einem anderen Lohnprogramm (docs/lohn-umstieg.md): Person, Beschäftigung, Steuer-
 * und Versicherungsmerkmale. Sätze der Krankenkasse stehen nicht in der Datei, sie kommen von der hinterlegten Kasse.
 */
export const EMPLOYEE_FIELDS = [
  { key: "personalnummer", label: "Personalnummer", hint: "Leer = die nächste freie", aliases: ["Personalnummer", "Personalnr", "Pers.-Nr.", "PersNr"] },
  { key: "vorname", label: "Vorname", aliases: ["Vorname", "firstName"] },
  { key: "nachname", label: "Nachname", aliases: ["Nachname", "Name", "Familienname", "lastName"] },
  { key: "geburtsdatum", label: "Geburtsdatum", hint: "Wie 31.12.1990", aliases: ["Geburtsdatum", "Geburtstag", "geb. am"] },
  { key: "strasse", label: "Straße", aliases: ["Straße", "Straße und Hausnummer", "Anschrift"] },
  { key: "plz", label: "PLZ", aliases: ["PLZ", "Postleitzahl"] },
  { key: "ort", label: "Ort", aliases: ["Ort", "Wohnort", "Stadt"] },
  { key: "eintritt", label: "Eintritt", aliases: ["Eintritt", "Eintrittsdatum", "Beschäftigt seit", "Beginn der Beschäftigung"] },
  { key: "austritt", label: "Austritt", hint: "Leer, solange die Beschäftigung läuft", aliases: ["Austritt", "Austrittsdatum", "Beschäftigt bis"] },
  {
    key: "art",
    label: "Beschäftigung",
    hint: "„Minijob“, „Geschäftsführer“ oder leer für sozialversicherungspflichtig; ohne Spalte zählt die Personengruppe",
    aliases: ["Beschäftigung", "Beschäftigungsart", "Art der Beschäftigung"],
  },
  { key: "monatsgehalt", label: "Monatsgehalt", hint: "Brutto wie 3.200,00", aliases: ["Monatsgehalt", "Gehalt", "Bruttogehalt", "Monatslohn", "Festlohn"] },
  { key: "stundenlohn", label: "Stundenlohn", hint: "Statt des Monatsgehalts, mit Wochenstunden", aliases: ["Stundenlohn", "Stundensatz"] },
  {
    key: "wochenstunden",
    label: "Wochenstunden",
    hint: "Gleichmäßig auf Montag bis Freitag verteilt",
    aliases: ["Wochenstunden", "Wochenarbeitszeit", "Arbeitszeit pro Woche", "Stunden pro Woche"],
  },
  { key: "urlaubstage", label: "Urlaubstage im Jahr", aliases: ["Urlaubstage im Jahr", "Urlaubstage", "Urlaubsanspruch", "Jahresurlaub"] },
  {
    key: "steuerId",
    label: "Steuer-ID",
    hint: "11 Ziffern",
    aliases: ["Steuer-ID", "IdNr", "Steueridentifikationsnummer", "Identifikationsnummer", "Steuer-IdNr."],
  },
  { key: "steuerklasse", label: "Steuerklasse", hint: "1 bis 6 oder I bis VI", aliases: ["Steuerklasse", "StKl"] },
  { key: "faktor", label: "Faktor", hint: "Nur in Steuerklasse IV, wie 0,925", aliases: ["Faktor", "Steuerfaktor"] },
  { key: "kinderfreibetraege", label: "Kinderfreibeträge", hint: "Wie 0,5 oder 2", aliases: ["Kinderfreibeträge", "Kinderfreibetrag", "ZKF", "KiFb"] },
  {
    key: "konfession",
    label: "Kirchensteuermerkmal",
    hint: "ev, rk, lt, rf, ak oder leer",
    aliases: ["Kirchensteuermerkmal", "Konfession", "Kirchensteuer", "KiSt-Merkmal", "Religion"],
  },
  {
    key: "svNummer",
    label: "Versicherungsnummer",
    aliases: ["Versicherungsnummer", "SV-Nummer", "Sozialversicherungsnummer", "Rentenversicherungsnummer", "RV-Nummer", "SVNR"],
  },
  { key: "personengruppe", label: "Personengruppe", hint: "3 Ziffern, etwa 101 oder 109", aliases: ["Personengruppe", "Personengruppenschlüssel", "PGR"] },
  {
    key: "beitragsgruppen",
    label: "Beitragsgruppen",
    hint: "4 Ziffern, etwa 1111",
    aliases: ["Beitragsgruppen", "Beitragsgruppenschlüssel", "Beitragsgruppe", "BGR"],
  },
  { key: "taetigkeitsschluessel", label: "Tätigkeitsschlüssel", hint: "9 Ziffern", aliases: ["Tätigkeitsschlüssel", "Tätigkeit"] },
  {
    key: "krankenkasseBetriebsnummer",
    label: "Betriebsnummer der Krankenkasse",
    hint: "8 Ziffern; die Kasse muss unter Personal › Krankenkassen angelegt sein",
    aliases: ["Betriebsnummer der Krankenkasse", "Betriebsnummer Krankenkasse", "BBNR KK", "Kassennummer"],
  },
  { key: "krankenkasse", label: "Krankenkasse", hint: "Name, wenn die Betriebsnummer fehlt", aliases: ["Krankenkasse", "Kasse", "Name der Krankenkasse"] },
  {
    key: "kinder",
    label: "Kinder unter 25",
    hint: "Zahl, für den Beitrag zur Pflegeversicherung",
    aliases: ["Kinder unter 25", "Zahl der Kinder", "Anzahl Kinder", "Kinder"],
  },
  {
    key: "elternteil",
    label: "Elternteil",
    hint: "ja oder nein; ohne Kinder zahlt ab 23 Jahren den Zuschlag für Kinderlose",
    aliases: ["Elternteil", "Elterneigenschaft"],
  },
  { key: "iban", label: "IBAN", aliases: ["IBAN", "Bankverbindung"] },
] as const satisfies readonly ImportField[];

/** Eine Zeile mit geprüften Werten; Regeln zwischen den Feldern prüft der Lohn (employeeSchema) */
export interface EmployeeImportRow {
  personalnummer: number | null;
  vorname: string;
  nachname: string;
  geburtsdatum: string;
  strasse: string;
  plz: string;
  ort: string;
  eintritt: string;
  austritt: string | null;
  art: Beschaeftigungsart;
  /** 0, wenn nur ein Stundenlohn angegeben ist */
  monatsgehalt: Cents;
  stundenlohn: Cents | null;
  /** Hundertstel Stunden, Montag bis Sonntag; leer ohne Angabe */
  arbeitszeit: number[];
  /** Zehnteltage */
  urlaubstage: number | null;
  steuerId: string;
  steuerklasse: number;
  faktor: number;
  kinderfreibetraege: number;
  konfession: Konfession | null;
  svNummer: string;
  personengruppe: string;
  beitragsgruppen: string;
  taetigkeitsschluessel: string;
  krankenkasse: string;
  krankenkasseBetriebsnummer: string;
  kinderUnter25: number;
  /** null, wenn die Datei nichts dazu sagt */
  elternteil: boolean | null;
  iban: string;
}

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

/** Zahl mit Dezimalkomma als Vielfaches von 1/teiler, etwa Tausendstel */
function dezimal(raw: string, label: string, teiler: number, max: number): Parsed<number> {
  const match = /^(\d{1,4})(?:[.,](\d{1,3}))?$/.exec(raw.trim());
  const wert = match ? Math.round(Number(`${match[1]}.${match[2] ?? "0"}`) * teiler) : null;
  return wert !== null && wert <= max * teiler ? ok(wert) : fail(`${label}: „${raw}“ ist keine Zahl bis ${max}`);
}

const ROEMISCH = ["i", "ii", "iii", "iv", "v", "vi"];

function parseSteuerklasse(raw: string): Parsed<number> {
  const wert = raw.trim().toLowerCase();
  const klasse = /^[1-6]$/.test(wert) ? Number(wert) : ROEMISCH.indexOf(wert) + 1;
  return klasse > 0 ? ok(klasse) : fail(`Steuerklasse: „${raw}“; möglich sind 1 bis 6`);
}

const OHNE_KIRCHENSTEUER = new Set(["", "-", "--", "keine", "kein", "ohne", "nein", "vd", "konfessionslos"]);

function parseKonfession(raw: string): Parsed<Konfession | null> {
  const wert = raw.trim().toLowerCase();
  if (OHNE_KIRCHENSTEUER.has(wert)) return ok(null);
  const treffer = Object.entries(KONFESSIONEN).find(([key, name]) => key === wert || name === wert || (wert.startsWith("kath") && key === "rk"));
  return treffer ? ok(treffer[0] as Konfession) : fail(`Kirchensteuermerkmal: „${raw}“; möglich sind ${Object.keys(KONFESSIONEN).join(", ")} oder leer`);
}

function parseArt(raw: string, personengruppe: string): Parsed<Beschaeftigungsart> {
  const wert = raw.trim().toLowerCase();
  if (wert === "") return ok(personengruppe === "109" ? "minijob" : "beschaeftigt");
  if (/minijob|geringf/.test(wert)) return ok("minijob");
  if (/gesch(ä|ae)ftsf(ü|ue)hrer|^ggf$/.test(wert)) return ok("ggf");
  if (/sozialversicherung|sv-?pflichtig|angestellt|teilzeit|vollzeit|midijob/.test(wert)) return ok("beschaeftigt");
  return fail(`Beschäftigung: „${raw}“; möglich sind „Minijob“, „Geschäftsführer“ oder „Sozialversicherungspflichtig“`);
}

function parseJaNein(raw: string, label: string): Parsed<boolean> {
  const wert = raw.trim().toLowerCase();
  if (["ja", "j", "x", "1", "true"].includes(wert)) return ok(true);
  if (["nein", "n", "0", "false"].includes(wert)) return ok(false);
  return fail(`${label}: „${raw}“; möglich sind ja und nein`);
}

export function employeeCandidates(table: CsvTable, mapping: ColumnMapping): RowCandidate<EmployeeImportRow>[] {
  return table.rows.map((row) => {
    const read = rowReader(row, mapping, EMPLOYEE_FIELDS, table.header.length);
    const { errors } = read;
    const wert = <T>(gelesen: Parsed<T>, ersatz: T): T => {
      if (gelesen.ok) return gelesen.value;
      errors.push(gelesen.error);
      return ersatz;
    };
    /** Leere Zelle → `ersatz`, sonst gelesen */
    const optional = <T>(key: string, lesen: (raw: string, label: string) => Parsed<T>, ersatz: T): T =>
      read.raw(key) ? wert(lesen(read.raw(key), read.label(key)), ersatz) : ersatz;
    const pflicht = (key: string) => {
      if (!read.raw(key)) errors.push(`${read.label(key)} fehlt`);
      return read.text(key);
    };
    const datum = (key: string) => (pflicht(key) ? wert(parseImportDate(read.raw(key), read.label(key)), "") : "");
    const ziffern = (key: string) => read.text(key).replace(/\s/g, "");
    const personengruppe = ziffern("personengruppe");
    const art = wert(parseArt(read.raw("art"), personengruppe), "beschaeftigt");
    const monatsgehalt = optional<Cents>("monatsgehalt", parseImportAmount, 0);
    const stundenlohn = optional<Cents | null>("stundenlohn", parseImportAmount, null);
    if (monatsgehalt === 0 && stundenlohn === null && errors.length === 0) errors.push("Monatsgehalt oder Stundenlohn fehlt");
    const woche = optional<number | null>("wochenstunden", (raw, label) => dezimal(raw, label, 100, 60), null);
    const nummer = optional<number | null>(
      "personalnummer",
      (raw, label) => (/^\d{1,6}$/.test(raw) ? ok(Number(raw)) : fail(`${label}: „${raw}“ ist keine Zahl`)),
      null,
    );
    // Ohne Steuerklasse gilt VI (§ 39c Abs. 1 EStG); im pauschal versteuerten Minijob zählt sie nicht
    if (!read.raw("steuerklasse") && art !== "minijob") errors.push("Steuerklasse fehlt");
    const value: EmployeeImportRow = {
      personalnummer: nummer,
      vorname: pflicht("vorname"),
      nachname: pflicht("nachname"),
      geburtsdatum: datum("geburtsdatum"),
      strasse: read.text("strasse"),
      plz: read.text("plz"),
      ort: read.text("ort"),
      eintritt: datum("eintritt"),
      austritt: optional<string | null>("austritt", parseImportDate, null),
      art,
      monatsgehalt: stundenlohn === null ? monatsgehalt : 0,
      stundenlohn,
      arbeitszeit: woche === null ? [] : jeWochentag(woche),
      urlaubstage: optional<number | null>("urlaubstage", (raw, label) => dezimal(raw, label, 10, 365), null),
      steuerId: ziffern("steuerId"),
      steuerklasse: optional("steuerklasse", parseSteuerklasse, 1),
      faktor: optional("faktor", (raw, label) => dezimal(raw, label, 1000, 1), 1000),
      kinderfreibetraege: optional("kinderfreibetraege", (raw, label) => dezimal(raw, label, 1000, 20), 0),
      konfession: optional<Konfession | null>("konfession", parseKonfession, null),
      svNummer: ziffern("svNummer").toUpperCase(),
      personengruppe,
      beitragsgruppen: ziffern("beitragsgruppen"),
      taetigkeitsschluessel: ziffern("taetigkeitsschluessel"),
      krankenkasse: read.text("krankenkasse"),
      krankenkasseBetriebsnummer: ziffern("krankenkasseBetriebsnummer"),
      kinderUnter25: optional("kinder", (raw, label) => dezimal(raw, label, 1, 20), 0),
      elternteil: optional<boolean | null>("elternteil", parseJaNein, null),
      iban: ziffern("iban").toUpperCase(),
    };
    return {
      line: row.line,
      title: [value.vorname, value.nachname].filter(Boolean).join(" ") || "(ohne Name)",
      value: errors.length > 0 ? null : value,
      errors,
      keys: employeeKeys(value),
    };
  });
}

/** Wochenstunden in Hundertsteln gleichmäßig auf Montag bis Freitag; der Rest der Teilung geht auf den Montag */
function jeWochentag(woche: number): number[] {
  const tag = Math.floor(woche / 5);
  return [woche - 4 * tag, tag, tag, tag, tag, 0, 0];
}

/** Woran eine Person wiedererkannt wird: Personalnummer, Steuer-ID, Versicherungsnummer oder Name mit Geburtsdatum */
export function employeeKeys(e: Pick<EmployeeImportRow, "personalnummer" | "steuerId" | "svNummer" | "vorname" | "nachname" | "geburtsdatum">) {
  const person = `${e.vorname} ${e.nachname}`.trim().toLowerCase();
  return [
    ...duplicateKey("Personalnummer", e.personalnummer === null ? "" : String(e.personalnummer)),
    ...duplicateKey("Steuer-ID", e.steuerId),
    ...duplicateKey("Versicherungsnummer", e.svNummer),
    ...(person && e.geburtsdatum
      ? [{ label: "Name und Geburtsdatum", value: `${e.vorname} ${e.nachname}, ${e.geburtsdatum}`, identity: `${person}|${e.geburtsdatum}` }]
      : []),
  ];
}
