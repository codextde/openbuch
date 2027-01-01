import type { ExpenseCategory, Kontenrahmen } from "../kontenplan.ts";

export { BARZAHLUNG_KONTO } from "./barzahlung-konto.ts";

/*
 * Konten, die nur OpenBuch bebucht, mit allem, was die Auswertungen über sie wissen müssen: Name im DATEV-Kontenrahmen 2026 (am Original
 * geprüft, SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175), Zeile der EÜR und Position der E-Bilanz (HGB-Taxonomie 6.9 und 6.10). Eigene
 * Konten, Kontenrahmenwechsel, EÜR und E-Bilanz lesen diese eine Tabelle.
 */

export interface OpenbuchKonto {
  SKR03: string;
  SKR04: string;
  name: string;
  /** „personal“: zählt wie die übrigen Kosten für Beschäftigte mit der Zahlung; null: wirkt in der EÜR nicht */
  euer: "personal" | "schuldzinsen" | "pauschale:entfernung" | "fahrtenArbeitsweg" | null;
  /** Nur GmbH und UG: Einzelunternehmen und GbR buchen dort weder frei noch per Import (ohneEuerZeile) */
  nurKapitalgesellschaft?: true;
  /** Aufwand, der den Gewinn der EÜR nicht mindert (§ 4 Abs. 5 EStG) */
  nichtAbziehbar?: true;
  /** Zwei Einträge: bei Soll- und bei Haben-Saldo */
  ebilanz: readonly [string] | readonly [string, string];
}

const REISE_ARBEITNEHMER = "is.netIncome.regular.operatingTC.otherCost.employee";
const BESCHRAENKT = "is.netIncome.regular.operatingTC.otherCost.limitedDeductible.other.miscellaneous";
const SONSTIGE_FORDERUNG = "bs.ass.currAss.receiv.other.other";
const VERBINDLICHKEIT_GESELLSCHAFTER = "bs.eqLiab.liab.shareholders.gmbh";

export const OPENBUCH_KONTEN = {
  reiseFahrtkosten: { SKR03: "4663", SKR04: "6663", name: "Reisekosten Arbeitnehmer Fahrtkosten", euer: "personal", ebilanz: [REISE_ARBEITNEHMER] },
  reiseVerpflegung: { SKR03: "4664", SKR04: "6664", name: "Reisekosten Arbeitnehmer Verpflegungsmehraufwand", euer: "personal", ebilanz: [REISE_ARBEITNEHMER] },
  reiseUebernachtung: { SKR03: "4666", SKR04: "6660", name: "Reisekosten Arbeitnehmer Übernachtungsaufwand", euer: "personal", ebilanz: [REISE_ARBEITNEHMER] },
  // Was Beschäftigten neben dem Lohn zusteht, bis es überwiesen, bar ausgezahlt oder mit dem Lohn verrechnet ist
  reiseVerbindlichkeit: {
    SKR03: "1755",
    SKR04: "3790",
    name: "Lohn- und Gehaltsverrechnungskonto",
    euer: "personal",
    ebilanz: ["bs.ass.currAss.receiv.other.employees", "bs.eqLiab.liab.other.employees"],
  },
  // Sonstige Posten (posten.ts): alle ohne Wirkung auf den Gewinn
  kautionGezahlt: { SKR03: "1525", SKR04: "1350", name: "Kautionen", euer: null, ebilanz: [SONSTIGE_FORDERUNG] },
  // Neben „Durchlaufende Posten“ (1590, 1370), über das OpenBuch Belege verrechnet
  fremdgeld: { SKR03: "1592", SKR04: "1374", name: "Fremdgeld", euer: null, ebilanz: [SONSTIGE_FORDERUNG, "bs.eqLiab.liab.other.other"] },
  rueckforderung: { SKR03: "1500", SKR04: "1300", name: "Sonstige Vermögensgegenstände", euer: null, ebilanz: [SONSTIGE_FORDERUNG] },
  darlehenGegeben: { SKR03: "1550", SKR04: "1360", name: "Darlehen (Forderung)", euer: null, ebilanz: [SONSTIGE_FORDERUNG] },
  forderungGesellschafter: {
    SKR03: "1381",
    SKR04: "1307",
    name: "Forderungen gegen GmbH-Gesellschafter",
    euer: null,
    ebilanz: ["bs.ass.currAss.receiv.shareholders.gmbh", VERBINDLICHKEIT_GESELLSCHAFTER],
  },
  gesellschafterdarlehenBis1: {
    SKR03: "0731",
    SKR04: "3511",
    name: "Verbindlichkeiten gegenüber Gesellschaftern, Restlaufzeit bis 1 Jahr",
    euer: null,
    ebilanz: [VERBINDLICHKEIT_GESELLSCHAFTER],
  },
  gesellschafterdarlehenBis5: {
    SKR03: "0740",
    SKR04: "3514",
    name: "Verbindlichkeiten gegenüber Gesellschaftern, Restlaufzeit 1 bis 5 Jahre",
    euer: null,
    ebilanz: [VERBINDLICHKEIT_GESELLSCHAFTER],
  },
  gesellschafterdarlehenUeber5: {
    SKR03: "0750",
    SKR04: "3517",
    name: "Verbindlichkeiten gegenüber Gesellschaftern, Restlaufzeit größer 5 Jahre",
    euer: null,
    ebilanz: [VERBINDLICHKEIT_GESELLSCHAFTER],
  },
  // Kennzeichen K: die Zinsen rechnet die Gewerbesteuer hinzu (gewerbesteuer.ts)
  zinsenGesellschafterdarlehen: {
    SKR03: "2114",
    SKR04: "7316",
    name: "Zinsen für Gesellschafterdarlehen",
    euer: "schuldzinsen",
    nurKapitalgesellschaft: true,
    ebilanz: ["is.netIncome.regular.fin.netInterest.expenses.regularInterest.PartnersLoans.other"],
  },
  // Einlage eines typisch stillen Gesellschafters (§ 230 HGB) und sein Anteil am Gewinn; ihn rechnet die Gewerbesteuer hinzu (gewerbesteuer.ts)
  stilleEinlage: {
    SKR03: "0760",
    SKR04: "3520",
    name: "Verbindlichkeiten gegenüber typisch stillen Gesellschaftern",
    euer: null,
    ebilanz: ["bs.eqLiab.liab.other.silentPartner.typ"],
  },
  gewinnanteilStille: {
    SKR03: "2493",
    SKR04: "7399",
    name: "Abgeführte Gewinnanteile an stille Gesellschafter",
    euer: null,
    ebilanz: ["is.netIncome.incomeSharing.gain.silentTypical", "is.netIncome.incomeSharing.loss.typPart"],
  },
  // Konto der Kategorie „eigeneVerpflegung“ (fruehstueck.ts)
  eigeneVerpflegung: {
    SKR03: "4672",
    SKR04: "6672",
    name: "Reisekosten Unternehmer (nicht abziehbarer Anteil)",
    euer: null,
    nichtAbziehbar: true,
    ebilanz: [`${BESCHRAENKT}.nonDeductible`],
  },
  // Wege mit einem betrieblichen Fahrzeug (arbeitsweg.ts): das erste Konto ist zugleich das der Entfernungspauschale (pauschalen.ts)
  wegeAbziehbar: {
    SKR03: "4678",
    SKR04: "6688",
    name: "Fahrten zwischen Wohnung und Betriebsstätte (abziehbarer Anteil)",
    euer: "pauschale:entfernung",
    ebilanz: [`${BESCHRAENKT}.deductible`],
  },
  wegeNichtAbziehbar: {
    SKR03: "4679",
    SKR04: "6689",
    name: "Fahrten zwischen Wohnung und Betriebsstätte (nicht abziehbarer Anteil)",
    euer: null,
    nichtAbziehbar: true,
    ebilanz: [`${BESCHRAENKT}.nonDeductible`],
  },
  wegeKuerzung: {
    SKR03: "4680",
    SKR04: "6690",
    name: "Fahrten zwischen Wohnung und Betriebsstätte (Haben)",
    euer: "fahrtenArbeitsweg",
    ebilanz: ["is.netIncome.regular.operatingTC.otherCost.vehicles"],
  },
} as const satisfies Record<string, OpenbuchKonto>;

/**
 * Kategorie einer Rechnung über eine Anzahlung vor der Leistung, bis die Schlussrechnung kommt (anzahlung.ts), DATEV „Geleistete Anzahlungen
 * auf Vorräte“. Kein Aufwand; nur mit Bilanz, in der EÜR ist die Zahlung gleich Ausgabe (§ 11 Abs. 2 Satz 1 EStG).
 */
export const GELEISTETE_ANZAHLUNG = "geleisteteAnzahlung" as const satisfies ExpenseCategory;

export type OpenbuchKontoSchluessel = keyof typeof OPENBUCH_KONTEN;

const ALLE = Object.values(OPENBUCH_KONTEN) as OpenbuchKonto[];

export const openbuchKonto = (schluessel: OpenbuchKontoSchluessel, kontenrahmen: Kontenrahmen): string => OPENBUCH_KONTEN[schluessel][kontenrahmen];

/** Angaben zu einem Konto, das nur OpenBuch bebucht, sonst undefined */
export const openbuchKontoAngaben = (kontenrahmen: Kontenrahmen, konto: string): OpenbuchKonto | undefined => ALLE.find((k) => k[kontenrahmen] === konto);

/** Ob Einzelunternehmen und GbR das Konto nicht selbst bebuchen (ohneEuerZeile); ohne eigene Angabe entscheidet die Zeile der EÜR */
export function openbuchOhneEuerZeile(kontenrahmen: Kontenrahmen, konto: string, zeile: (kontenrahmen: Kontenrahmen, konto: string) => unknown): boolean {
  const angaben = openbuchKontoAngaben(kontenrahmen, konto);
  return angaben?.nichtAbziehbar ? false : (angaben?.nurKapitalgesellschaft ?? zeile(kontenrahmen, konto) === null);
}

/** Nummern je Schlüssel, in beiden Rahmen gleich aufgebaut (eigene Konten, Wechsel des Kontenrahmens) */
export const OPENBUCH_KONTONUMMERN: Record<Kontenrahmen, Record<OpenbuchKontoSchluessel, string>> = {
  SKR03: nummern("SKR03"),
  SKR04: nummern("SKR04"),
};

function nummern(kontenrahmen: Kontenrahmen): Record<OpenbuchKontoSchluessel, string> {
  const paare = Object.entries(OPENBUCH_KONTEN).map(([schluessel, konto]) => [schluessel, konto[kontenrahmen]]);
  return Object.fromEntries(paare) as Record<OpenbuchKontoSchluessel, string>;
}

/** Nummer und Name der Konten */
export const OPENBUCH_KONTO_NAMEN: Record<Kontenrahmen, Record<string, string>> = {
  SKR03: Object.fromEntries(ALLE.map((k) => [k.SKR03, k.name])),
  SKR04: Object.fromEntries(ALLE.map((k) => [k.SKR04, k.name])),
};
