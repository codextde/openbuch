import type {
  Beschaeftigungsgruppe,
  Cents,
  Kurzfristig,
  LohnFahrrad,
  LohnRente,
  LohnVersorgungswerk,
  LohnVorsorge,
  LohnVwl,
  Meldeangaben,
  OertlicherFeiertag,
  TeilmonatMethode,
  Urlaubsverfall,
  WeitereBeschaeftigung,
} from "@haben/core";
import { date, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/* Eigene Tabellen zum Lohn (drizzle-openbuch/lohn-kern_*.sql) */

/** Lohndaten, die es in `employees` nicht gibt; Beträge je Monat, wo nichts anderes steht */
export interface LohnZusatz {
  /** Freiwilliges Mitglied der gesetzlichen Krankenversicherung, der Arbeitgeber führt den Beitrag ab */
  kvFreiwillig: boolean;
  /** Tatsächliche Beiträge zur privaten Kranken- und Pflegeversicherung, Grenze des Zuschusses */
  pkvBeitragKv: Cents;
  pkvBeitragPv: Cents;
  /** Freibetrag und Hinzurechnungsbetrag aus den ELStAM */
  freibetrag: Cents;
  hinzurechnung: Cents;
  /** Dieselben im Jahr, für die Lohnsteuerbescheinigung */
  freibetragJahr: Cents;
  hinzurechnungJahr: Cents;
  /** Ersatz ohne Steuer-ID (§ 39c Abs. 1 EStG): Steuerklasse VI oder bis zu drei Monate die voraussichtlichen Merkmale */
  ohneSteuerId: "" | "klasse6" | "voraussichtlich";
  /** Vertragliche Sonderzahlungen im Jahr */
  sonderzahlungen: Cents;
  /** false: Übergangsbereich nicht anwenden, etwa wegen einer weiteren Beschäftigung */
  uebergangsbereich: boolean;
  /** Lohn je Stunde statt eines festen Monatsgehalts; `monatsgehalt` ist dann der Lohn eines üblichen Monats */
  stundenlohn: Cents | null;
  /** Vereinbarte Arbeitszeit je Wochentag, Montag bis Sonntag, in Hundertstelstunden; leer ohne Angabe */
  arbeitszeit: number[];
  arbeitetFeiertags: boolean;
  /** Urlaubstage im Jahr in Zehnteln */
  urlaubstage: number | null;
  /** Warum Personengruppe oder Beitragsgruppen von den abgeleiteten abweichen */
  schluesselNotiz: string;
  /** Besondere Beschäftigung; kurzfristig steht in `art` als Minijob */
  gruppe: "" | Beschaeftigungsgruppe;
  /** Einschätzung zur kurzfristigen Beschäftigung */
  kurzfristig: Kurzfristig;
  /** Pauschale Lohnsteuer auf den ganzen Lohn (§ 40a Abs. 1 und 2a EStG) in Prozent; 0 ohne. Die 2 % im Minijob stehen in `pauschsteuer` */
  pauschal: 0 | 20 | 25;
  /** Die Person trägt die pauschale Lohnsteuer selbst */
  pauschsteuerSelbst: boolean;
  /** Rente der Person mit einem Verzicht auf die Versicherungsfreiheit */
  rente: LohnRente;
  /** Mitglied einer berufsständischen Versorgung und dafür von der gesetzlichen Rentenversicherung befreit */
  versorgungswerk: LohnVersorgungswerk | null;
  /** Die Person bestätigt, dass kein anderer Arbeitgeber die Aktivrente berücksichtigt (§ 39b Abs. 2 EStG) */
  aktivrenteBestaetigt: boolean;
  /** Betriebliche Fahrräder zur privaten Nutzung */
  fahrraeder: LohnFahrrad[];
  /** Verträge zur Betriebsrente und zu vermögenswirksamen Leistungen */
  vorsorge: LohnVorsorge[];
  vwl: LohnVwl[];
  /** Kennung der Kostenstelle (KOST1) für Lohnjournal und Buchung; leer ohne */
  kostenstelle: string;
}

/** Spalten von `employees`, die ab einem Monat gelten und deshalb in den Fassungen stehen */
export const LOHN_SPALTEN = [
  "art",
  "monatsgehalt",
  "dienstwagen",
  "steuerklasse",
  "faktor",
  "kinderfreibetraege",
  "konfession",
  "krankenversicherung",
  "krankenkasse",
  "krankenkasseBetriebsnummer",
  "zusatzbeitrag",
  "pkvBasisbeitrag",
  "pkvZuschuss",
  "kinderlosenzuschlag",
  "kinderUnter25",
  "u1Satz",
  "u2Satz",
  "rvBefreit",
  "pauschsteuer",
  "personengruppe",
  "beitragsgruppen",
  "taetigkeitsschluessel",
  "statusfeststellung",
] as const satisfies readonly (keyof typeof employees.$inferSelect)[];

export type LohnWerte = Pick<typeof employees.$inferSelect, (typeof LOHN_SPALTEN)[number]> & LohnZusatz;

export interface Kind {
  vorname: string;
  geburtsdatum: string;
  /** Tag, an dem der Nachweis vorlag; null: noch nicht nachgewiesen */
  nachweisAm: string | null;
  /** Nachweis aus dem digitalen Verfahren (DaBPV) */
  digital: boolean;
}

export interface PersonAngaben extends Meldeangaben {
  geschlecht: "" | "w" | "m" | "d" | "x";
  titel: string;
  namenszusatz: string;
  geburtsname: string;
  geburtsort: string;
  geburtsland: string;
  staatsangehoerigkeit: string;
  familienstand: "" | "ledig" | "verheiratet" | "geschieden" | "verwitwet";
  /** Elterneigenschaft nachgewiesen, auch für erwachsene Kinder: kein Zuschlag für Kinderlose */
  elternteil: boolean;
  /** null: noch nicht erfasst, dann gelten Zahl und Haken in `employees` */
  kinder: Kind[] | null;
  austrittsgrund: string;
  /** Frühere Beschäftigung derselben Person */
  vorherigeBeschaeftigungId: string | null;
  /** Beschäftigungen bei anderen Arbeitgebern */
  weitere: WeitereBeschaeftigung[];
  /** Eingang des Antrags auf Befreiung von der Rentenversicherungspflicht im Minijob und seiner Aufhebung; mit Datum geht es vor `rvBefreit` */
  rvAntragAm: string | null;
  rvAufhebungAm: string | null;
}

/** `id` ist die des Mitarbeiters */
export const mitarbeiterAngaben = pgTable("openbuch_mitarbeiter", {
  id: uuid("id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  angaben: jsonb("angaben").$type<PersonAngaben>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mitarbeiterVersionen = pgTable(
  "openbuch_mitarbeiter_versionen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    gueltigAb: date("gueltig_ab", { mode: "string" }).notNull(),
    werte: jsonb("werte").$type<LohnWerte>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.employeeId, t.gueltigAb)],
);

/** Betriebsdaten für den Lohn, Bereich `lohn` in `openbuch_einstellungen` */
export interface Lohnbetrieb {
  /** Betriebsnummer des Arbeitgebers (Bundesagentur für Arbeit) */
  betriebsnummer: string;
  /** Wirtschaftszweig mit Sofortmeldung, „keiner“, wenn keiner zutrifft, leer ohne Angabe */
  branche: string;
  /** Eigene Steuernummer der Betriebsstätte für die Lohnsteuer; leer gilt die der Firma */
  lohnsteuernummer: string;
  ansprechpartner: string;
  telefon: string;
  /** Tag im Monat, bis zu dem der Lohn gerechnet sein soll; null ohne Erinnerung */
  erinnerungstag: number | null;
  /** Wie das Gehalt bei Eintritt oder Austritt im Monat anteilig wird */
  teilmonat: TeilmonatMethode;
  /** Unfallversicherung: Betriebsnummer der Berufsgenossenschaft und Unternehmensnummer mit 15 Ziffern */
  uvBetriebsnummer: string;
  uvUnternehmensnummer: string;
  /** Höchstes Entgelt je Person und Jahr, wo `UV_TRAEGER` den Träger oder das Jahr nicht kennt */
  uvHoechstbetrag: Cents | null;
  /** Konto des Finanzamts für die Lohnsteuer; mit Lastschrift bucht es selbst ab */
  finanzamtIban: string;
  finanzamtLastschrift: boolean;
  /** Feiertage der Gemeinde, die nicht im ganzen Land gelten */
  oertlicheFeiertage: OertlicherFeiertag[];
  urlaubsverfall: Urlaubsverfall;
  /** Kirchensteuer auf pauschale Lohnsteuer: nur für Mitglieder mit Nachweis der übrigen, oder vereinfacht für alle */
  kirchePauschal: "nachweis" | "vereinfacht";
  /** Tag der Krankheit, an dem ein Attest vorliegen muss; nach § 5 Abs. 1 EFZG der vierte, der Vertrag darf es früher verlangen */
  attestAbTag: number;
  /** Letzte Betriebsprüfung der Rentenversicherung: Tag ihres Endes und letzter geprüfter Monat (JJJJ-MM) */
  pruefungAm: string | null;
  pruefungBis: string;
}

/** Tabelle aus 0001_openbuch.sql, je Bereich eine Zeile; `id` nur für das Audit-Log */
export const openbuchEinstellungen = pgTable("openbuch_einstellungen", {
  id: uuid("id").notNull().unique().defaultRandom(),
  bereich: text("bereich").primaryKey(),
  werte: jsonb("werte").notNull(),
  geaendertAt: timestamp("geaendert_at", { withTimezone: true }).notNull().defaultNow(),
});
