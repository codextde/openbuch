import { type BasisPoints, type Cents, formatEuro } from "./money.ts";
import type { SachbezugUmsatz } from "./openbuch/lohn-dienstwagen.ts";
import type { VorsorgeAnteil } from "./openbuch/lohn-vorsorge.ts";

/*
 * Lohnarten: was neben dem Grundlohn in eine Abrechnung kommt, mit der Behandlung in Steuer und Sozialversicherung
 * (docs/lohn-bezuege.md). `lohnabrechnung` rechnet mit den daraus gebildeten Posten, nicht mit den Lohnarten.
 *
 * - Pauschale Steuer mit 25 % (§ 40 Abs. 2 EStG) macht beitragsfrei (§ 1 Abs. 1 Satz 1 Nr. 3 SvEV); mit 30 % nach § 37b EStG
 *   bleibt die Zuwendung an eigene Beschäftigte beitragspflichtig.
 * - Der Zuschuss zu Fahrten zur Arbeit mit dem Auto geht mit 15 % pauschal bis zur Entfernungspauschale (§ 40 Abs. 2 Satz 2
 *   Nr. 1 Buchst. b EStG), ebenso beitragsfrei (§ 1 Abs. 1 Satz 1 Nr. 3 SvEV).
 * - Zuschläge für Nacht, Sonntag und Feiertag sind nur bis zu festen Teilen des Grundlohns frei: in der Steuer aus höchstens
 *   50 € je Stunde (§ 3b EStG), in der Sozialversicherung aus höchstens 25 € (§ 1 Abs. 1 Satz 1 Nr. 1 SvEV).
 * - Eine Abfindung wegen Verlust des Arbeitsplatzes ist kein Arbeitsentgelt (§ 14 SGB IV, BSG 12 RK 20/88) und wird wie jeder
 *   sonstige Bezug besteuert: Die Fünftelregelung gibt es seit 2025 nur noch in der Steuererklärung (§ 39b Abs. 3 EStG).
 */

export type PostenSteuer = "laufend" | "einmalig" | "abfindung" | "frei" | "pauschal15" | "pauschal25" | "pauschal30";
export type PauschalSteuer = Extract<PostenSteuer, `pauschal${string}`>;
export type PostenSv = "laufend" | "einmalig" | "frei";
/** Geld im Brutto, Sachbezug im Brutto ohne Auszahlung, nur zur Information oder erst nach dem Netto */
export type PostenWirkung = "geld" | "sachbezug" | "info" | "netto";

interface Behandlung {
  steuer: PostenSteuer;
  sv: PostenSv;
  wirkung: PostenWirkung;
}

/** Behandlungen, aus denen eigene Lohnarten entstehen */
export const LOHNART_BASEN = {
  laufend: { label: "Laufender Bezug, steuer- und beitragspflichtig", steuer: "laufend", sv: "laufend", wirkung: "geld" },
  einmalig: { label: "Einmalzahlung, steuer- und beitragspflichtig", steuer: "einmalig", sv: "einmalig", wirkung: "geld" },
  frei: { label: "Steuer- und beitragsfreier Bezug", steuer: "frei", sv: "frei", wirkung: "geld" },
  sachbezug: { label: "Sachbezug, steuer- und beitragspflichtig", steuer: "laufend", sv: "laufend", wirkung: "sachbezug" },
  pauschal15: { label: "Fahrtkosten, pauschal mit 15 % besteuert, beitragsfrei", steuer: "pauschal15", sv: "frei", wirkung: "geld" },
  pauschal25: { label: "Pauschal mit 25 % besteuert, beitragsfrei", steuer: "pauschal25", sv: "frei", wirkung: "geld" },
  pauschal30: { label: "Sachzuwendung, pauschal mit 30 % besteuert (§ 37b EStG)", steuer: "pauschal30", sv: "einmalig", wirkung: "sachbezug" },
  zahlung: { label: "Zahlung nach dem Netto", steuer: "frei", sv: "frei", wirkung: "netto" },
  abzug: { label: "Abzug vom Netto", steuer: "frei", sv: "frei", wirkung: "netto" },
} as const satisfies Record<string, Behandlung & { label: string }>;

export type LohnartBasis = keyof typeof LOHNART_BASEN;

export type LohnartGruppe = "laufend" | "einmalig" | "sachbezug" | "zuschuss" | "netto";
export const LOHNART_GRUPPEN: Record<LohnartGruppe, string> = {
  laufend: "Laufende Bezüge",
  einmalig: "Einmalzahlungen",
  sachbezug: "Sachbezüge und pauschal Versteuertes",
  zuschuss: "Zuschüsse und Fahrten",
  netto: "Vorschuss, Abschlag, Abzüge",
};

export interface Lohnart {
  name: string;
  gruppe: LohnartGruppe;
  basis: LohnartBasis;
  /** Eingabe in Stunden mal Satz; `prozent` ist der Teil des Stundenlohns, 25 für einen Zuschlag */
  stunden?: { prozent: number };
  /** Zuschlag nach § 3b EStG; `stunden.prozent` ist der steuerfreie Höchstsatz */
  zuschlag?: true;
  /** Der eingegebene positive Betrag mindert den Lohn oder die Auszahlung */
  abzug?: true;
  hilfe?: string;
  /** Abweichend von der Basis, etwa ein pauschal besteuerter Sachbezug */
  wirkung?: PostenWirkung;
  /** Hilft im Dialog beim Betrag (`lohnrechner.ts`) */
  rechner?: "fahrten" | "mahlzeiten" | "kilometer";
  /** Zeile der Lohnsteuerbescheinigung, in der ein steuerfreier oder pauschal besteuerter Bezug steht */
  zeile?: BescheinigungZeile;
}

/** Zeilen der Lohnsteuerbescheinigung neben dem Arbeitslohn, mit ihrem Text im amtlichen Muster */
export const BESCHEINIGUNG_ZEILEN = {
  15: "Leistungen, die dem Progressionsvorbehalt unterliegen (z. B. Lohnersatzleistungen)",
  17: "Steuerfreie Arbeitgeberleistungen, die auf die Entfernungspauschale anzurechnen sind",
  18: "Pauschal mit 15 % besteuerte Arbeitgeberleistungen für Fahrten zwischen Wohnung und erster Tätigkeitsstätte",
  20: "Steuerfreie Verpflegungszuschüsse bei Auswärtstätigkeit",
  21: "Steuerfreie Arbeitgeberleistungen bei doppelter Haushaltsführung",
} as const;
export type BescheinigungZeile = keyof typeof BESCHEINIGUNG_ZEILEN;

const lohnart = (
  gruppe: LohnartGruppe,
  name: string,
  basis: LohnartBasis,
  weiteres: Pick<Lohnart, "stunden" | "zuschlag" | "abzug" | "hilfe" | "zeile" | "wirkung" | "rechner"> = {},
): Lohnart => ({
  name,
  gruppe,
  basis,
  ...weiteres,
});

const fortzahlung = (name: string, hilfe: string): Lohnart =>
  lohnart("laufend", name, "laufend", { hilfe: `${hilfe}. OpenBuch schlägt den Betrag vor; er ist steuer- und beitragspflichtig` });

const zuschlag = (name: string, prozent: number, hilfe: string): Lohnart =>
  lohnart("laufend", name, "frei", {
    stunden: { prozent },
    zuschlag: true,
    hilfe: `${hilfe} Nur für tatsächlich geleistete Stunden; was über den Grenzen liegt, wird versteuert und verbeitragt`,
  });

export const LOHNARTEN = {
  stunden: lohnart("laufend", "Stundenlohn", "laufend", { stunden: { prozent: 100 }, hilfe: "Nur bei Beschäftigten mit Stundenlohn: die Stunden des Monats" }),
  feiertagslohn: lohnart("laufend", "Lohn für Feiertage", "laufend", {
    stunden: { prozent: 100 },
    hilfe: "Nur beim Stundenlohn: Stunden, die wegen eines Feiertags ausfallen (§ 2 EFZG)",
  }),
  urlaubslohn: lohnart("laufend", "Urlaubsentgelt", "laufend", {
    stunden: { prozent: 100 },
    hilfe: "Nur beim Stundenlohn: Stunden im Urlaub mit dem Durchschnitt der letzten 13 Wochen (§ 11 BUrlG)",
  }),
  krankenlohn: lohnart("laufend", "Lohnfortzahlung bei Krankheit", "laufend", {
    stunden: { prozent: 100 },
    hilfe: "Nur beim Stundenlohn: Stunden, die wegen Krankheit ausfallen, höchstens sechs Wochen (§ 3 EFZG)",
  }),
  freistellung: lohnart("laufend", "Bezahlte Freistellung", "laufend", {
    stunden: { prozent: 100 },
    hilfe: "Nur beim Stundenlohn: bezahlt frei oder Mutterschutzlohn im Beschäftigungsverbot (§ 18 MuSchG)",
  }),
  ueberstunden: lohnart("laufend", "Überstunden", "laufend", { stunden: { prozent: 100 } }),
  ueberstundenzuschlag: lohnart("laufend", "Überstundenzuschlag", "laufend", {
    stunden: { prozent: 25 },
    hilfe: "25 % des Stundenlohns; einen anderen Satz trägst du selbst ein",
  }),
  nachtzuschlag: zuschlag("Nachtzuschlag", 25, "20 bis 6 Uhr, höchstens 25 % des Grundlohns."),
  nachtzuschlag40: zuschlag("Nachtzuschlag 0 bis 4 Uhr", 40, "Nur wenn die Arbeit vor 0 Uhr begonnen hat, höchstens 40 %."),
  sonntagszuschlag: zuschlag("Sonntagszuschlag", 50, "Höchstens 50 %, neben dem Nachtzuschlag möglich."),
  feiertagszuschlag: zuschlag("Feiertagszuschlag", 125, "Gesetzliche Feiertage und der 31. Dezember ab 14 Uhr, höchstens 125 %."),
  festtagszuschlag: zuschlag("Zuschlag Weihnachten und 1. Mai", 150, "24. Dezember ab 14 Uhr, 25. und 26. Dezember und 1. Mai, höchstens 150 %."),
  zuschlag_urlaub: fortzahlung("Zuschläge im Urlaub", "Durchschnitt der Zuschläge vor dem Urlaub (§ 11 BUrlG)"),
  zuschlag_krank: fortzahlung("Zuschläge bei Krankheit", "Durchschnitt der Zuschläge für ausgefallene Stunden (§ 4 EFZG)"),
  zuschlag_feiertag: fortzahlung("Zuschläge am freien Feiertag", "Durchschnitt der Zuschläge für ausgefallene Stunden (§ 2 EFZG)"),
  zuschlag_verbot: fortzahlung("Zuschläge im Beschäftigungsverbot", "Durchschnitt der drei Monate vor der Schwangerschaft (§ 18 MuSchG)"),
  zulage: lohnart("laufend", "Zulage", "laufend"),
  provision: lohnart("laufend", "Provision", "laufend"),
  minusstunden: lohnart("laufend", "Minusstunden", "laufend", {
    stunden: { prozent: 100 },
    abzug: true,
    hilfe: "Nur beim Austritt und nur, wenn die Person die fehlenden Stunden selbst zu vertreten hat",
  }),
  weihnachtsgeld: lohnart("einmalig", "Weihnachtsgeld", "einmalig"),
  urlaubsgeld: lohnart("einmalig", "Urlaubsgeld", "einmalig"),
  praemie: lohnart("einmalig", "Prämie, Bonus", "einmalig"),
  tantieme: lohnart("einmalig", "Tantieme", "einmalig"),
  jubilaeum: lohnart("einmalig", "Jubiläumszuwendung", "einmalig"),
  urlaubsabgeltung: lohnart("einmalig", "Urlaubsabgeltung", "einmalig", {
    hilfe: "Nur beim Austritt, für Urlaub, der nicht mehr genommen wird (§ 7 Abs. 4 BUrlG)",
  }),
  nachzahlung: lohnart("einmalig", "Nachzahlung nach dem Austritt", "einmalig", {
    hilfe: "Einmaliges, das nach dem Austritt gezahlt wird. Fehlt laufender Lohn, stornierst du den Monat, für den er zusteht",
  }),
  abfindung: lohnart("einmalig", "Abfindung", "einmalig", {
    hilfe: "Für den Verlust des Arbeitsplatzes: beitragsfrei, ohne Fünftelregelung (die gibt es seit 2025 nur in der Steuererklärung)",
  }),
  sachbezug50: lohnart("sachbezug", "Sachbezug bis 50 € im Monat", "sachbezug", {
    hilfe: "Gutscheine und Waren, zusammen höchstens 50 € im Monat (§ 8 Abs. 2 Satz 11 EStG). Darüber ist alles steuer- und beitragspflichtig",
  }),
  geschenk60: lohnart("sachbezug", "Geschenk zu einem persönlichen Anlass", "sachbezug", {
    hilfe: "Etwa zum Geburtstag, je Anlass höchstens 60 € brutto (R 19.6 LStR). Darüber ist alles steuer- und beitragspflichtig",
  }),
  sachbezug: lohnart("sachbezug", "Sachbezug, steuerpflichtig", "sachbezug"),
  betriebsveranstaltung: lohnart("sachbezug", "Betriebsveranstaltung", "pauschal25", {
    hilfe: "Kosten je Person brutto. 110 € sind frei, zweimal im Jahr (§ 19 Abs. 1 Nr. 1a EStG); der Rest wird mit 25 % pauschal besteuert",
  }),
  erholungsbeihilfe: lohnart("sachbezug", "Erholungsbeihilfe", "pauschal25", {
    hilfe: "Im Jahr höchstens 156 €, dazu 104 € für Verheiratete und 52 € je Kind (§ 40 Abs. 2 Nr. 3 EStG)",
  }),
  sachgeschenk: lohnart("sachbezug", "Sachgeschenk, pauschal besteuert (§ 37b EStG)", "pauschal30", {
    hilfe: "30 % zahlt der Betrieb; Sozialversicherung fällt trotzdem an. Gilt einheitlich für alle Beschäftigten im Jahr",
  }),
  mutterschaftszuschuss: lohnart("laufend", "Zuschuss zum Mutterschaftsgeld", "frei", {
    zeile: 15,
    hilfe: "Vom Mutterschaftsgeld bis zum Netto (§ 20 MuSchG), steuer- und beitragsfrei. OpenBuch schlägt den Betrag vor, wenn Mutterschutz eingetragen ist",
  }),
  jobticket: lohnart("zuschuss", "Zuschuss zu Bus und Bahn", "frei", {
    zeile: 17,
    hilfe: "Fahrkarten der Person für Bus und Bahn zur Arbeit oder im Nahverkehr, auch das Deutschlandticket (§ 3 Nr. 15 EStG). Nur zusätzlich zum Lohn",
  }),
  jobticket_firma: lohnart("zuschuss", "Jobticket von der Firma", "frei", {
    zeile: 17,
    wirkung: "info",
    hilfe: "Fahrkarte, die der Betrieb kauft und stellt (§ 3 Nr. 15 EStG). Trag ein, was sie kostet; ausgezahlt wird nichts",
  }),
  fahrtkosten: lohnart("zuschuss", "Fahrtkostenzuschuss fürs Auto", "pauschal15", {
    zeile: 18,
    rechner: "fahrten",
    hilfe:
      "Für Wege zur Arbeit, höchstens die Entfernungspauschale. Der Betrieb zahlt 15 % Steuer (§ 40 Abs. 2 Satz 2 Nr. 1 EStG), die Person nichts. Nur zusätzlich zum Lohn",
  }),
  internet: lohnart("zuschuss", "Internetzuschuss", "pauschal25", {
    hilfe:
      "Für den Anschluss zu Hause. Bis 50 € im Monat reicht eine Erklärung der Person (R 40.2 Abs. 5 LStR), der Betrieb zahlt 25 % Steuer. Nur zusätzlich zum Lohn",
  }),
  kindergarten: lohnart("zuschuss", "Kindergartenzuschuss", "frei", {
    hilfe:
      "Betreuung und Verpflegung von Kindern vor der Schule außerhalb des Haushalts, gegen Rechnung im Original (§ 3 Nr. 33 EStG). Nur zusätzlich zum Lohn",
  }),
  mahlzeiten: lohnart("zuschuss", "Mahlzeiten vom Betrieb", "pauschal25", {
    wirkung: "sachbezug",
    rechner: "mahlzeiten",
    hilfe:
      "Essen im Betrieb zum amtlichen Sachbezugswert, abzüglich dessen, was die Person zahlt. Der Betrieb zahlt 25 % Steuer (§ 40 Abs. 2 Satz 1 Nr. 1 EStG)",
  }),
  verpflegung: lohnart("zuschuss", "Verpflegung auf Dienstreisen", "zahlung", {
    zeile: 20,
    hilfe:
      "Steuerfrei im Inland 14 € ab mehr als 8 Stunden und für An- und Abreisetage, 28 € für volle Tage (§ 3 Nr. 16 EStG). Nur, was nicht schon unter Reisekosten abgerechnet ist",
  }),
  verpflegung25: lohnart("zuschuss", "Verpflegung über der Pauschale", "pauschal25", {
    hilfe: "Noch einmal bis zur Höhe der steuerfreien Pauschale, mit 25 % Steuer für den Betrieb (§ 40 Abs. 2 Satz 1 Nr. 4 EStG)",
  }),
  kilometergeld: lohnart("zuschuss", "Kilometergeld für Dienstfahrten", "zahlung", {
    rechner: "kilometer",
    hilfe:
      "Fahrten für den Betrieb mit dem eigenen Fahrzeug, steuerfrei 0,30 € je Kilometer (§ 3 Nr. 16 EStG). Nur, was nicht schon unter Reisekosten abgerechnet ist",
  }),
  doppelter_haushalt: lohnart("zuschuss", "Doppelte Haushaltsführung", "zahlung", {
    zeile: 21,
    hilfe: "Steuerfrei, etwa bis 1.000 € im Monat für die Wohnung am Arbeitsort im Inland (§ 3 Nr. 16, § 9 Abs. 1 Satz 3 Nr. 5 EStG)",
  }),
  auslagen: lohnart("netto", "Auslagenersatz", "zahlung", { hilfe: "Belegte Ausgaben für den Betrieb und steuerfreie Reisekosten" }),
  vorschuss: lohnart("netto", "Vorschuss auszahlen", "zahlung", { hilfe: "Kommt mit diesem Lohn und wird ab dem nächsten Monat verrechnet" }),
  abschlag: lohnart("netto", "Abschlag, schon gezahlt", "abzug", { abzug: true, hilfe: "Teil dieses Lohns, den du vorab überwiesen hast" }),
  rueckzahlung: lohnart("netto", "Vorschuss privat zurückgezahlt", "abzug", {
    abzug: true,
    hilfe: "Mindert den offenen Vorschuss, nicht die Auszahlung",
  }),
  nettoabzug: lohnart("netto", "Sonstiger Abzug vom Netto", "abzug", { abzug: true, hilfe: "Etwa Miete oder ein Personalkauf" }),
} as const satisfies Record<string, Lohnart>;

export type LohnartKey = keyof typeof LOHNARTEN;
export const LOHNART_KEYS = Object.keys(LOHNARTEN) as LohnartKey[];
export const istLohnartKey = (key: string): key is LohnartKey => Object.hasOwn(LOHNARTEN, key);
const STUNDENLOHN: ReadonlySet<string | undefined> = new Set<LohnartKey>(["stunden", "feiertagslohn", "urlaubslohn", "krankenlohn", "freistellung"]);
/** Grundlohn aus Stunden: gearbeitet oder bezahlt ohne Arbeit */
export const istStundenlohn = (key: string | undefined): boolean => STUNDENLOHN.has(key);
/** Zuschlag nach § 3b EStG für Nacht, Sonntag oder Feiertag */
export const istZuschlag = (key: string | undefined): boolean => key !== undefined && istLohnartKey(key) && (LOHNARTEN[key] as Lohnart).zuschlag === true;

/** Summen der Bezüge, die in eigenen Zeilen der Lohnsteuerbescheinigung stehen */
export function bescheinigungZeilen(
  bestandteile: readonly { lohnart?: string; betrag: Cents; sachbezug?: "kfz"; pauschal?: object }[],
): Partial<Record<BescheinigungZeile, Cents>> {
  const summen: Partial<Record<BescheinigungZeile, Cents>> = {};
  for (const { lohnart: key, betrag, sachbezug, pauschal } of bestandteile) {
    // Wege mit dem Dienstwagen, soweit pauschal versteuert (§ 41b Abs. 1 Satz 2 Nr. 7 EStG)
    const zeile = sachbezug === "kfz" && pauschal ? 18 : key && istLohnartKey(key) ? (LOHNARTEN[key] as Lohnart).zeile : undefined;
    if (zeile) summen[zeile] = (summen[zeile] ?? 0) + betrag;
  }
  return summen;
}

/** Vom Rechenkern selbst gebildet, nicht eintragbar */
export const VERRECHNUNG = { vorschuss: "verrechnung", ueberzahlung: "ueberzahlung", korrektur: "korrektur" } as const;

/** Ein Posten der Abrechnung neben dem Grundlohn */
export interface Lohnposten extends Behandlung {
  lohnart: string;
  bezeichnung: string;
  /** In Cent; negativ bei einem Abzug */
  betrag: Cents;
  /** Hundertstelstunden und Satz je Stunde, wenn so eingegeben */
  menge?: number;
  satz?: Cents;
  /** Eigene Bemessung der Umsatzsteuer eines Sachbezugs */
  umsatz?: SachbezugUmsatz;
  /** Betriebliche Altersversorgung: was von den Grenzen des Jahres genutzt ist */
  vorsorge?: VorsorgeAnteil;
  /** Zahlung an einen Dritten: Vertrag oder Pfändung und der Betrag */
  dritte?: { id: string; betrag: Cents };
  unpfaendbar?: true; // Von Hand gekennzeichnet (§§ 850a, 851 ZPO)
  /** Zuschlag nach § 3b EStG: Höchstsatz und Grundlohn je Stunde, aus denen `mitFreigrenzen` den freien Teil rechnet */
  zuschlag?: { prozent: number; grundlohn: Cents };
}

/** Wochen im Monat, mit denen aus dem Wochen- der Monatslohn wird */
const MONATSWOCHEN = { zaehler: 13, nenner: 3 };

/** Stundenlohn aus dem Monatsgehalt: Gehalt durch Wochenstunden (in Hundertsteln) mal 13/3 */
export const stundensatz = (monatsgehalt: Cents, wochenstunden: number): Cents | null =>
  wochenstunden > 0 ? Math.round((monatsgehalt * 100 * MONATSWOCHEN.nenner) / (wochenstunden * MONATSWOCHEN.zaehler)) : null;

/** Grundlohn je Stunde für § 3b EStG: das Monatsgehalt durch das 4,35fache der Wochenstunden (R 3b Abs. 2 Satz 3 LStR) */
export const grundlohnJeStunde = (monatsgehalt: Cents, wochenstunden: number): Cents | null =>
  wochenstunden > 0 ? Math.round((monatsgehalt * 10_000) / (wochenstunden * 435)) : null;

/** Regelmäßiger Monatslohn aus dem Stundenlohn; danach richten sich Minijob, Midijob und Schätzung */
export const monatslohn = (stundenlohn: Cents, wochenstunden: number): Cents =>
  Math.round((stundenlohn * wochenstunden * MONATSWOCHEN.zaehler) / (100 * MONATSWOCHEN.nenner));

export interface PostenEingabe {
  bezeichnung?: string;
  betrag: Cents | null;
  menge: number | null;
  satz: Cents | null;
}

export type PostenErgebnis = { ok: true; posten: Lohnposten } | { ok: false; meldung: string };

/**
 * Posten aus einer Eingabe; `stundenlohn` ist der Satz ohne eigene Angabe. Der freie Teil eines Zuschlags nach § 3b EStG richtet sich nach
 * dem Grundlohn, zu dem auch laufende Zulagen gehören
 */
export function lohnposten(key: string, art: Lohnart, e: PostenEingabe, stundenlohn: Cents | null, grundlohn: Cents | null = stundenlohn): PostenErgebnis {
  const { steuer, sv, wirkung } = LOHNART_BASEN[art.basis];
  const vorzeichen = art.abzug ? -1 : 1;
  const kopf = {
    lohnart: key,
    bezeichnung: e.bezeichnung?.trim() || art.name,
    steuer: key === "abfindung" ? ("abfindung" as const) : steuer,
    sv: key === "abfindung" ? ("frei" as const) : sv,
    wirkung: art.wirkung ?? wirkung,
  };
  if (!art.stunden) {
    return e.betrag && e.betrag > 0
      ? { ok: true, posten: { ...kopf, betrag: vorzeichen * e.betrag } }
      : { ok: false, meldung: `${kopf.bezeichnung}: Der Betrag fehlt.` };
  }
  const satz = e.satz ?? (stundenlohn === null ? null : Math.round((stundenlohn * art.stunden.prozent) / 100));
  if (!e.menge || e.menge <= 0) return { ok: false, meldung: `${kopf.bezeichnung}: Die Stunden fehlen.` };
  if (!satz || satz <= 0) return { ok: false, meldung: `${kopf.bezeichnung}: Trag den Satz je Stunde ein oder die Arbeitszeit in den Stammdaten.` };
  if (art.zuschlag && grundlohn === null)
    return { ok: false, meldung: `${kopf.bezeichnung}: Für den steuerfreien Teil fehlt die Arbeitszeit in den Stammdaten.` };
  const frei = art.zuschlag && grundlohn !== null ? { zuschlag: { prozent: art.stunden.prozent, grundlohn } } : {};
  return { ok: true, posten: { ...kopf, betrag: vorzeichen * Math.round((e.menge * satz) / 100), menge: e.menge, satz, ...frei } };
}

// ------------------------------------------------------------------ Freigrenzen

/** § 8 Abs. 2 Satz 11 EStG, je Monat über alle Sachbezüge */
export const SACHBEZUG_FREIGRENZE: Cents = 50_00;
/** R 19.6 Abs. 1 LStR, je Anlass */
export const ANLASS_FREIGRENZE: Cents = 60_00;
/** § 19 Abs. 1 Satz 1 Nr. 1a EStG, je Veranstaltung und Person */
export const VERANSTALTUNG_FREIBETRAG: Cents = 110_00;
/** § 40 Abs. 2 Satz 1 Nr. 3 EStG im Jahr, ohne Ehegatten und Kinder */
export const ERHOLUNG_GRENZE: Cents = 156_00;

/** § 3b Abs. 2 Satz 1 EStG und § 1 Abs. 1 Satz 1 Nr. 1 SvEV, je Stunde */
export const ZUSCHLAG_GRUNDLOHN: { steuer: Cents; sv: Cents } = { steuer: 50_00, sv: 25_00 };

/** Teilt einen Zuschlag: ganz frei, nur steuerfrei, und was über Höchstsatz oder 50 € Grundlohn liegt */
function zuschlagTeile(p: Lohnposten, { prozent, grundlohn }: NonNullable<Lohnposten["zuschlag"]>): Lohnposten[] {
  const { zuschlag: _, menge = 0, satz: __, ...posten } = p;
  const hoechstens = (grenze: Cents) => Math.min(Math.round((menge * prozent * Math.min(grundlohn, grenze)) / 10_000), p.betrag);
  const [steuerfrei, svfrei] = [hoechstens(ZUSCHLAG_GRUNDLOHN.steuer), hoechstens(ZUSCHLAG_GRUNDLOHN.sv)];
  const teile: Lohnposten[] = [
    { ...p, betrag: svfrei },
    { ...posten, bezeichnung: `${p.bezeichnung}, Grundlohn über 25 €`, betrag: steuerfrei - svfrei, sv: "laufend" },
    { ...posten, bezeichnung: `${p.bezeichnung}, über den Grenzen`, betrag: p.betrag - steuerfrei, steuer: "laufend", sv: "laufend" },
  ];
  return teile.filter((t) => t.betrag > 0).map(({ zuschlag: ___, ...t }) => t);
}

const steuerfrei = (p: Lohnposten): Lohnposten => ({ ...p, steuer: "frei", sv: "frei", wirkung: "info" });

/** Wendet die Freigrenzen an: Was darunter liegt, steht nur zur Information in der Abrechnung */
export function mitFreigrenzen(posten: readonly Lohnposten[]): { posten: Lohnposten[]; hinweise: string[] } {
  const gutscheine = posten.filter((p) => p.lohnart === "sachbezug50").reduce((s, p) => s + p.betrag, 0);
  const hinweise: string[] = [];
  if (gutscheine > SACHBEZUG_FREIGRENZE) {
    hinweise.push(
      `Sachbezüge von ${formatEuro(gutscheine)} liegen über der Freigrenze von ${formatEuro(SACHBEZUG_FREIGRENZE)} im Monat; damit ist alles steuer- und beitragspflichtig (§ 8 Abs. 2 Satz 11 EStG).`,
    );
  }
  const ergebnis = posten.flatMap((p): Lohnposten[] => {
    if (p.zuschlag) return zuschlagTeile(p, p.zuschlag);
    if (p.lohnart === "sachbezug50") return [gutscheine <= SACHBEZUG_FREIGRENZE ? steuerfrei(p) : p];
    if (p.lohnart === "geschenk60") {
      if (p.betrag <= ANLASS_FREIGRENZE) return [steuerfrei(p)];
      hinweise.push(`${p.bezeichnung}: ${formatEuro(p.betrag)} liegen über 60 € je Anlass; damit ist alles steuer- und beitragspflichtig (R 19.6 LStR).`);
      return [{ ...p, steuer: "einmalig", sv: "einmalig" }];
    }
    if (p.lohnart === "betriebsveranstaltung") {
      const frei = Math.min(p.betrag, VERANSTALTUNG_FREIBETRAG);
      hinweise.push("Die 110 € für Betriebsveranstaltungen gibt es für höchstens zwei im Jahr (§ 19 Abs. 1 Satz 1 Nr. 1a EStG).");
      return [
        steuerfrei({ ...p, betrag: frei }),
        ...(p.betrag > frei ? [{ ...p, bezeichnung: `${p.bezeichnung}, über 110 €`, betrag: p.betrag - frei, wirkung: "sachbezug" as const }] : []),
      ];
    }
    if (p.lohnart === "erholungsbeihilfe" && p.betrag > ERHOLUNG_GRENZE) {
      hinweise.push(`${p.bezeichnung}: Mehr als 156 € im Jahr geht nur mit Ehegatten (104 €) und Kindern (je 52 €), § 40 Abs. 2 Satz 1 Nr. 3 EStG.`);
    }
    return [p];
  });
  return { posten: ergebnis, hinweise };
}

/** Ob die Posten Einmaliges enthalten; dafür braucht die Rechnung den Stand des Jahres */
export const brauchtJahresstand = (posten: readonly Lohnposten[]): boolean =>
  mitFreigrenzen(posten).posten.some((p) => p.steuer === "einmalig" || p.steuer === "abfindung" || p.sv === "einmalig");

/** Sätze der Pauschalsteuer in Basispunkten */
export const PAUSCHALSATZ: Record<PauschalSteuer, BasisPoints> = { pauschal15: 1500, pauschal25: 2500, pauschal30: 3000 };
export const istPauschal = (steuer: PostenSteuer): steuer is PauschalSteuer => Object.hasOwn(PAUSCHALSATZ, steuer);
