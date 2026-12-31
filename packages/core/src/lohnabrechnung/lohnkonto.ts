import { type Cents, formatDecimal, formatEuro, toCsv } from "../money.ts";

/*
 * Lohnkonto je Arbeitnehmer und Kalenderjahr (§ 41 Abs. 1 EStG, https://www.gesetze-im-internet.de/estg/__41.html),
 * mit den Einzelangaben aus § 4 LStDV (https://www.gesetze-im-internet.de/lstdv/__4.html):
 * - Abs. 1 Nr. 1: Vorname, Familienname, Tag der Geburt, Wohnort, Wohnung und die allgemeinen Besteuerungsmerkmale;
 *   ändern sie sich im Jahr, auch ab wann. Haben hält die Merkmale je Abrechnung fest, die Änderung steht so in der Zeile.
 * - Abs. 1 Nr. 2: Frei- und Hinzurechnungsbetrag aus den ELStAM, mit den Merkmalen je Abrechnung.
 * - Abs. 2 Nr. 1 und 3: je Lohnabrechnung Tag der Lohnzahlung, Lohnzahlungszeitraum, Arbeitslohn getrennt nach Barlohn
 *   und Sachbezügen und die einbehaltene Lohnsteuer; dazu Soli und Kirchensteuer. Sachbezüge stehen als „davon“ neben
 *   dem Bruttoarbeitslohn, der Barlohn ist der Rest. Beim Dienstwagen (#2293) ist der Zeitraum der Zeile der
 *   Abgabezeitraum, der Wert der nach § 8 Abs. 2 Sätze 2 und 3 EStG; ein Entgelt des Arbeitnehmers, das ihn mindert,
 *   rechnet Haben nicht. Das steht in PDF und CSV als Angabe dabei (`lohnkontoSachbezug`). Einen Abgabeort nennt das
 *   Lohnkonto nicht.
 * - Abs. 2 Nr. 4: steuerfreie Bezüge; das ist der Zuschuss zur privaten Kranken- und Pflegeversicherung (§ 3 Nr. 62 EStG).
 * - Abs. 2 Nr. 8: pauschal besteuerte Bezüge (§ 40a Abs. 2 EStG, Minijob) und die Pauschsteuer.
 * - Abs. 2 Nr. 2: der Großbuchstabe U je Unterbrechung, im Kopf mit ihrer Dauer.
 * Freistellungsbescheinigungen (Abs. 1 Nr. 3) und Versorgungsbezüge (Nr. 4) kommen in den Fällen, die Haben abrechnet, nicht vor.
 * Einen Eintrag zum Altersentlastungsbetrag (§ 24a EStG) verlangt § 4 LStDV nicht.
 * Aufbewahren bis zum Ablauf des sechsten Kalenderjahres nach der letzten eingetragenen Lohnzahlung (§ 41 Abs. 1 Satz 9 EStG).
 */

export interface LohnkontoMitarbeiter {
  vorname: string;
  nachname: string;
  geburtsdatum: string;
  /** Wohnung und Wohnort */
  anschrift: string[];
  steuerId: string;
  personalnummer: string;
  eintritt: string;
  austritt: string | null;
  /** Merkmale zum Zeitpunkt der Ausgabe, etwa „Steuerklasse I, Kinderfreibeträge 0, evangelisch“ */
  merkmale: string;
  /** Sozialversicherung, etwa „Gesellschafter-Geschäftsführer ohne SV-Pflicht“ oder „TK, Beitragsgruppen 1111“ */
  sozialversicherung: string;
  /** Unterbrechungen mit Großbuchstaben U (§ 41 Abs. 1 Satz 5 EStG) */
  unterbrechungen?: readonly { von: string; bis: string }[];
}

export interface LohnkontoZeile {
  /** Tag der Lohnzahlung, bei einem Storno der Tag des Stornos */
  zahltag: string;
  /** Lohnzahlungszeitraum: Monat 1 bis 12 */
  monat: number;
  storno: boolean;
  /** Statt „Abrechnung“, etwa der Lohnsteuer-Jahresausgleich */
  art?: string;
  /** Besteuerungsmerkmale, mit denen abgerechnet wurde */
  merkmale: string;
  brutto: Cents;
  /** Im Brutto enthaltene Sachbezüge; der Barlohn ist das Brutto ohne sie */
  sachbezug: Cents;
  steuerBrutto: Cents;
  steuerfrei: Cents;
  pauschalBrutto: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  pauschsteuer: Cents;
  svArbeitnehmer: Cents;
  svArbeitgeber: Cents;
  netto: Cents;
  /** Einmalzahlung im Brutto (§ 41 Abs. 1 Satz 3 EStG: Art des Arbeitslohns) */
  einmalig?: { bezeichnung: string; betrag: Cents };
  /** Als Aktivrente steuerfrei, in `steuerfrei` enthalten (§ 3 Nr. 21 EStG) */
  aktivrente?: Cents;
  /** Zu den Sachbezügen gehört ein Dienstwagen */
  dienstwagen?: boolean;
  /** Entgelt der Person für den Dienstwagen, um das der Sachbezug gemindert ist (§ 4 Abs. 2 Nr. 3 Satz 2 LStDV) */
  nutzungsentgelt?: Cents;
}

type Betraege = Omit<LohnkontoZeile, "zahltag" | "monat" | "storno" | "art" | "merkmale" | "einmalig" | "aktivrente" | "dienstwagen" | "nutzungsentgelt">;

export interface Lohnkonto {
  jahr: number;
  mitarbeiter: LohnkontoMitarbeiter;
  zeilen: LohnkontoZeile[];
  summe: Betraege;
  /** Ende der Aufbewahrung, JJJJ-MM-TT; null ohne Lohnzahlung */
  aufbewahrenBis: string | null;
}

const BETRAEGE: (keyof Betraege)[] = [
  "brutto",
  "sachbezug",
  "steuerBrutto",
  "steuerfrei",
  "pauschalBrutto",
  "lohnsteuer",
  "soli",
  "kirchensteuer",
  "pauschsteuer",
  "svArbeitnehmer",
  "svArbeitgeber",
  "netto",
];

/** Zeilen nach Zahltag; ein Storno steht mit negativen Beträgen als eigene Zeile darin */
export function lohnkonto(jahr: number, mitarbeiter: LohnkontoMitarbeiter, zeilen: readonly LohnkontoZeile[]): Lohnkonto {
  const sortiert = [...zeilen].sort((a, b) => a.zahltag.localeCompare(b.zahltag) || a.monat - b.monat || Number(a.storno) - Number(b.storno));
  const summe = Object.fromEntries(BETRAEGE.map((k) => [k, sortiert.reduce((s, z) => s + z[k], 0)])) as unknown as Betraege;
  const letzte = sortiert.at(-1)?.zahltag;
  return { jahr, mitarbeiter, zeilen: sortiert, summe, aufbewahrenBis: letzte ? `${Number(letzte.slice(0, 4)) + 6}-12-31` : null };
}

/**
 * Angaben zum Sachbezug Dienstwagen nach § 4 Abs. 2 Nr. 3 Satz 2 LStDV, die nicht in den Spalten stehen: Abgabezeitraum,
 * maßgebender Wert und Entgelt; null, wenn das Jahr keinen hat
 */
export function lohnkontoSachbezug(k: Lohnkonto): string | null {
  if (!k.zeilen.some((z) => z.dienstwagen)) return null;
  const entgelt = k.zeilen.reduce((s, z) => s + (z.storno ? -1 : 1) * (z.nutzungsentgelt ?? 0), 0);
  const nutzungsentgelt = entgelt ? `gemindert um ${formatEuro(entgelt)} Nutzungsentgelt des Arbeitnehmers` : "ohne Nutzungsentgelt des Arbeitnehmers";
  return `laufend je Lohnzahlungszeitraum, Wert nach § 8 Abs. 2 Sätze 2 und 3 EStG, ${nutzungsentgelt}`;
}

const SPALTEN = [
  "Tag der Zahlung",
  "Zeitraum",
  "Art",
  "Merkmale",
  "Bruttoarbeitslohn",
  "davon Sachbezüge",
  "Steuerpflichtig",
  "Steuerfrei",
  "Pauschal besteuert",
  "Lohnsteuer",
  "Solidaritätszuschlag",
  "Kirchensteuer",
  "Pauschsteuer",
  "SV Arbeitnehmer",
  "SV Arbeitgeber",
  "Netto",
];

export const lohnkontoArt = (z: LohnkontoZeile): string =>
  `${z.storno ? "Storno" : (z.art ?? "Abrechnung")}${z.storno && z.art ? ` ${z.art}` : ""}${z.einmalig ? `, darin ${z.einmalig.bezeichnung} ${formatDecimal(z.einmalig.betrag)}` : ""}${z.aktivrente ? `, Aktivrente ${formatDecimal(z.aktivrente)} steuerfrei` : ""}`;

/** „2: 02.03.2026 – 20.03.2026, …“; leer ohne Unterbrechung */
export const grossbuchstabenText = (u: LohnkontoMitarbeiter["unterbrechungen"]): string =>
  u?.length ? `${u.length}: ${u.map((z) => `${datum(z.von)} – ${datum(z.bis)}`).join(", ")}` : "";

const datum = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Lohnkonto als CSV (Semikolon, Dezimalkomma): Kopf mit den Angaben zur Person, dann je Zahlung eine Zeile und die Summe */
export function lohnkontoCsv(k: Lohnkonto): string {
  const m = k.mitarbeiter;
  const sachbezug = lohnkontoSachbezug(k);
  const kopf: string[][] = [
    ["Lohnkonto", String(k.jahr)],
    ["Name", `${m.nachname}, ${m.vorname}`],
    ["Personalnummer", m.personalnummer],
    ["Geburtsdatum", datum(m.geburtsdatum)],
    ["Anschrift", m.anschrift.join(", ")],
    ["Steuer-ID", m.steuerId],
    ["Besteuerungsmerkmale", m.merkmale],
    ["Sozialversicherung", m.sozialversicherung],
    ["Eintritt", datum(m.eintritt)],
    ["Austritt", m.austritt ? datum(m.austritt) : ""],
    ...(sachbezug ? [["Sachbezug Dienstwagen", sachbezug]] : []),
    ...(m.unterbrechungen?.length ? [["Großbuchstabe U", grossbuchstabenText(m.unterbrechungen)]] : []),
    [],
  ];
  const zeilen = k.zeilen.map((z) => [
    datum(z.zahltag),
    `${String(z.monat).padStart(2, "0")}/${k.jahr}`,
    lohnkontoArt(z),
    z.merkmale,
    ...BETRAEGE.map((b) => z[b]),
  ]);
  return toCsv([...kopf, SPALTEN, ...zeilen, ["Summe", "", "", "", ...BETRAEGE.map((b) => k.summe[b])]]);
}
