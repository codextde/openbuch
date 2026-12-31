import { naechsterWerktag } from "./holidays.ts";
import { letzterZahltagVorjahr } from "./lohnsteuer-anmeldung.ts";
import { pauschalBesteuert } from "./lohnabrechnung/pauschal.ts";
import type { LohnAusland } from "./lohnabrechnung/ausland.ts";
import type { Konfession, LohnStammdaten } from "./lohnabrechnung/typen.ts";
import { werteAus } from "./lohnsteuerbescheinigung-werte.ts";
import type { BescheinigungZeile } from "./lohnarten.ts";
import type { Cents } from "./money.ts";
import { jahrNachAustritt } from "./openbuch/lohn-nach-austritt.ts";
import { svBeschaeftigtJahr, type SvBeitraege } from "./sozialversicherung/index.ts";
import type { Bundesland } from "./steuernummer.ts";

/*
 * Elektronische Lohnsteuerbescheinigung (§ 41b EStG, https://www.gesetze-im-internet.de/estg/__41b.html) je Arbeitnehmer
 * und Kalenderjahr aus den festgeschriebenen, nicht stornierten Abrechnungen. Zeilen nach dem amtlichen Muster des
 * Ausdrucks (BMF-Schreiben vom 29.8.2025 für 2026,
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Lohnsteuer/2025-08-29-ausdruck-elektr-lstbesch-2026.html)
 * und den Elementen der Schnittstelle Lohnsteuerbescheinigung 2025 (lstb202501.xsd im ERiC-Paket).
 *
 * Bescheinigt werden nur Fälle, die Haben abrechnet; was darüber hinausginge, ist „nicht unterstützt“ statt still falsch:
 * - Zeile 3 ist der steuerpflichtige Arbeitslohn der Abrechnungen mit Sachbezügen und sonstigen Bezügen, ohne pauschal
 *   besteuerte. Zeile 10 (2025: Zeile 19) nennt daraus Abfindung und Jubiläumszuwendung, seit 2025 ohne Ermäßigung.
 *   Die Zeilen 15, 17, 18, 20 und 21 kommen aus den Lohnarten, 16a und 16b aus einer Freistellung; 8 und 9 bleiben leer.
 * - Zeilen 22a und 23a: Anteile zur gesetzlichen Rentenversicherung; 25 bis 27: die vom Lohn einbehaltenen Beiträge zur
 *   Kranken-, Pflege- und Arbeitslosenversicherung. Führt der Betrieb die Beiträge freiwillig Versicherter ab, stehen in 25
 *   und 26 die ganzen Beiträge und in 24a und 24c sein Zuschuss; bei privat Versicherten nur der Zuschuss in 24b und 24c
 *   (BMF-Schreiben vom 9.9.2019, https://esth.bundesfinanzministerium.de/lsth/2025/B-Anhaenge/Anhang-23/I/inhalt.html).
 *   Für 2025 bleiben diese Fälle draußen: Das XML dafür ist nicht gegen ERiC geprüft.
 * - Pauschal besteuerter Lohn bekommt keine Bescheinigung (§ 41b Abs. 6 EStG); ein Minijob nach den ELStAM bekommt eine. Wechselt die Besteuerung im Jahr, zählen nur
 *   die Monate nach den ELStAM; eine Abfindung im Minijob steht für sich.
 * - Rechnete ein anderes Programm die ersten Monate, kommen dessen Werte als Vortrag dazu, oder die Bescheinigung beginnt erst
 *   mit dem ersten hier abgerechneten Monat.
 * - Monate ganz ohne Lohn brauchen keine Abrechnung, wenn der Anlass eingetragen ist; die Unterbrechungen zählt Zeile 2 mit
 *   dem Großbuchstaben U (§ 41 Abs. 1 Satz 5 EStG).
 */

/** Zeilen, die ein Vortrag zu den Abrechnungen dazulegt */
export const VORTRAG_ZEILEN = [
  "lohnsteuer",
  "soli",
  "kirchensteuer",
  "mehrjaehrig",
  "rvArbeitgeber",
  "rvArbeitnehmer",
  "kvArbeitnehmer",
  "pvArbeitnehmer",
  "avArbeitnehmer",
] as const;

/** Was aus einer festgeschriebenen, nicht stornierten Abrechnung in die Bescheinigung eingeht */
export interface LstbAbrechnung {
  /** Lohnzahlungszeitraum, 1 bis 12; laufender Arbeitslohn gehört in das Jahr, in dem er endet (§ 38a Abs. 1 Satz 2 EStG) */
  monat: number;
  /** Tag der Lohnzahlung, JJJJ-MM-TT */
  zahltag: string;
  /** Stand der Stammdaten, mit dem abgerechnet wurde */
  stammdaten: LohnStammdaten;
  steuerBrutto: Cents;
  svBrutto: Cents;
  /** Abfindung und Jubiläumszuwendung im steuerpflichtigen Arbeitslohn */
  mehrjaehrig?: Cents;
  /** Steuerfreies und pauschal Besteuertes mit eigener Zeile, aus `bescheinigungZeilen` */
  weitere?: Partial<Record<BescheinigungZeile, Cents>>;
  /** Als Aktivrente steuerfreier Lohn und der eigene Beitrag zum Versorgungswerk, den der Betrieb überweist */
  aktivrente?: Cents;
  versorgungswerk?: Cents;
  /** Sonst steuerfreier Lohn, aus dem Beiträge fällig waren, aus `steuerfreiMitBeitraegen` */
  steuerfrei?: Cents;
  /** Einmaliges nach dem Austritt; laufender Lohn kann es dort nicht geben */
  nachAustritt?: boolean;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  sv: Pick<SvBeitraege, "kv" | "kvZusatz" | "pv" | "rv" | "av" | "bemessung" | "zuschuss" | "fiktiv">;
}

/** Was das bisherige Programm für die ersten Monate des Jahres gerechnet hat (docs/lohn-umstieg.md) */
export interface LstbVortrag {
  /** Letzter Monat, den es abgerechnet hat */
  bisMonat: number;
  /**
   * Eine Bescheinigung für das ganze Jahr oder je Programm eine eigene. Zwei gehen, wenn sich die Werte nicht übernehmen lassen
   * (ELStAM-FAQ der Finanzverwaltung zum Programmwechsel im laufenden Jahr).
   */
  bescheinigung: "gemeinsam" | "getrennt";
  /** Beträge seit Jahresbeginn, benannt wie in LstbWerte; was fehlt, ist 0 */
  werte: Partial<Record<(typeof VORTRAG_ZEILEN)[number], Cents>> & { arbeitslohn: Cents; pkvBasis?: Cents };
}

export interface LstbEingabe {
  jahr: number;
  /** Beginn und Ende der Beschäftigung laut Stammdaten, JJJJ-MM-TT */
  eintritt: string;
  austritt: string | null;
  abrechnungen: readonly LstbAbrechnung[];
  vortrag?: LstbVortrag | null;
  /** Monate des Jahres mit einem Entwurf, der noch nicht festgeschrieben ist */
  entwuerfe: readonly number[];
  /** Monate ganz ohne Lohn, deren Anlass feststeht, und die Zahl der Großbuchstaben U */
  ohneLohn?: readonly number[];
  unterbrechungen?: number;
  heute: string;
}

/** Besteuerungsmerkmale ab einem Tag; ändern sie sich im Jahr, gibt es mehrere (Schnittstelle: höchstens 24) */
export interface LstbMerkmale {
  gueltigAb: string;
  steuerklasse: number;
  /** Faktor in Tausendsteln, 1000 ohne */
  faktor: number;
  /** Zahl der Kinderfreibeträge in Tausendsteln */
  kinderfreibetraege: number;
  konfession: Konfession | null;
  /** Steuerfreier Jahresbetrag und Jahreshinzurechnungsbetrag; fehlen ohne */
  freibetragJahr?: Cents;
  hinzurechnungJahr?: Cents;
}

/** Bescheinigte Werte in Cent, benannt nach den Zeilen des amtlichen Musters */
export interface LstbWerte {
  jahr: number;
  /** Zeile 1: Bescheinigungszeitraum, JJJJ-MM-TT */
  von: string;
  bis: string;
  /** Zeile 2: Anzahl der Großbuchstaben U; fehlt ohne */
  unterbrechungen?: number;
  /** Zeile 2: Großbuchstaben FR mit dem Land bei freigestellten Grenzgängern aus Frankreich; fehlen ohne */
  grenzgaengerFr?: NonNullable<LohnAusland["fr"]>;
  /** Zeile 3 */
  bruttoarbeitslohn: Cents;
  /** Zeilen 4 bis 6 */
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  /** Zeile 10, 2025 Zeile 19: Entschädigungen und Arbeitslohn für mehrere Jahre, in Zeile 3 enthalten; fehlt ohne solche */
  mehrjaehrig?: Cents;
  /** Zeilen 15 bis 21; fehlt ohne solche */
  weitere?: Partial<Record<BescheinigungZeile, Cents>>;
  /** Zeilen 22a und 23a: gesetzliche Rentenversicherung */
  rvArbeitgeber: Cents;
  rvArbeitnehmer: Cents;
  /** Zeile 16c, 2026 eine freie Zeile: steuerfreie Aktivrente (§ 3 Nr. 21 EStG); fehlt ohne */
  aktivrente?: Cents;
  /** Ab 2027: dieselbe je Monat (1 bis 12), nur für die LSTMitteilung */
  aktivrenteMonate?: Partial<Record<number, Cents>>;
  /** Zeilen 22b und 23b: Versorgungswerk; 23b nur, wenn der Betrieb den Beitrag überweist. Fehlen ohne */
  werkArbeitgeber?: Cents;
  werkArbeitnehmer?: Cents;
  /** Zeilen 24a bis 24c: steuerfreie Zuschüsse zur freiwilligen gesetzlichen, zur privaten Kranken- und zur Pflegeversicherung; fehlen ohne */
  zuschussGkv?: Cents;
  zuschussPkv?: Cents;
  zuschussPv?: Cents;
  /** Zeilen 25 bis 27 */
  kvArbeitnehmer: Cents;
  pvArbeitnehmer: Cents;
  avArbeitnehmer: Cents;
  /**
   * Private Basiskranken- und Pflege-Pflichtversicherung: Monatsbeitrag im letzten Lohnzahlungszeitraum (ab 2026 in der
   * linken Spalte des Ausdrucks, § 39 Abs. 4 Nr. 4 Buchst. b EStG) und Jahressumme (2025 inklusive Mindestvorsorgepauschale in Zeile 28).
   */
  pkvBasis: { letzterMonat: Cents; jahr: Cents } | null;
  /** Beiträge zur privaten Versicherung, die den Zuschuss begründen (§ 39 Abs. 4 Nr. 4 Buchst. a EStG), im letzten Monat; fehlen ohne */
  pkvZuschussbeitrag?: Cents;
  /** Änderten sich die beiden im Jahr: jeder Stand mit dem Tag, ab dem er gilt, nur für die LSTMitteilung */
  pkvVerlauf?: LstbPkvStand[];
  merkmale: LstbMerkmale[];
}

export interface LstbPkvStand {
  gueltigAb: string;
  basisbeitrag: Cents;
  zuschussbeitrag: Cents;
}

export type LstbErgebnis =
  | { status: "bereit"; werte: LstbWerte }
  /** Keine Bescheinigung nötig: keine Abrechnung oder nur pauschal besteuerter Arbeitslohn */
  | { status: "keine"; meldung: string }
  /** Noch nicht: Entwürfe, fehlende Monate oder das Lohnkonto ist noch nicht abzuschließen */
  | { status: "offen"; meldung: string }
  | { status: "nicht-unterstuetzt"; meldung: string };

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const pad = (n: number) => String(n).padStart(2, "0");
const letzterTag = (jahr: number, monat: number) => `${jahr}-${pad(monat)}-${pad(new Date(Date.UTC(jahr, monat, 0)).getUTCDate())}`;
const datumText = (iso: string) => iso.split("-").reverse().join(".");

/** Zeile für Abfindungen und Lohn für mehrere Jahre im amtlichen Muster des Jahres */
export const zeileMehrjaehrig = (jahr: number): string => (jahr >= 2026 ? "10" : "19");

const entwurfOffen = (monate: readonly number[]): LstbErgebnis => ({
  status: "offen",
  meldung: `Für ${monate.map((m) => MONATE[m - 1]).join(", ")} gibt es einen Entwurf; erst festschreiben oder löschen.`,
});

export const istMinijob = (a: LstbAbrechnung) => a.stammdaten.art === "minijob";
/** Nur pauschal besteuert; eine Abfindung im Minijob folgt den ELStAM */
const pauschal = (a: LstbAbrechnung) => pauschalBesteuert(a.stammdaten) && a.steuerBrutto === 0;

/** Fälle, deren XML für 2025 nicht geprüft ist */
function nurAb2026(s: LohnStammdaten): string | null {
  if (s.art === "minijob" && !pauschalBesteuert(s)) return "Einen Minijob ohne Pauschsteuer";
  if (s.faktor !== 1000) return "Das Faktorverfahren";
  if (s.freibetrag || s.hinzurechnung) return "Einen Frei- oder Hinzurechnungsbetrag";
  if (s.kv.art === "privat" && (s.art === "beschaeftigt" || s.kv.arbeitgeberzuschuss > 0)) return "Einen Zuschuss zur privaten Krankenversicherung";
  if (s.kv.art === "gesetzlich" && s.kv.freiwillig) return "Die Beiträge freiwillig Versicherter";
  return null;
}

/** Was gegen eine Bescheinigung spricht, die Haben sicher ausstellen kann; null, wenn nichts */
function nichtUnterstuetzt(a: LstbAbrechnung, jahr: number): string | null {
  const s = a.stammdaten;
  const monat = `${MONATE[a.monat - 1]}`;
  // Laufender Arbeitslohn des Jahres ist er nur, wenn er im Jahr oder bis drei Wochen danach zufließt (R 39b.2 Abs. 1 Nr. 7
  // LStR); sonst ist er ein sonstiger Bezug des Zahlungsjahres (R 39b.2 Abs. 2 Satz 2 Nr. 8 LStR, § 38a Abs. 1 Satz 3 EStG),
  // wie in der Lohnsteuer-Anmeldung
  if (a.zahltag < `${jahr}-01-01` || a.zahltag > letzterZahltagVorjahr(jahr + 1)) {
    return `Der Lohn für ${monat} ${jahr} mit Zahltag ${datumText(a.zahltag)} ist ein sonstiger Bezug des Jahres ${a.zahltag.slice(0, 4)} (R 39b.2 Abs. 2 Satz 2 Nr. 8 LStR); das bescheinigt Haben nicht.`;
  }
  const spaeter = jahr < 2026 ? (nurAb2026(s) ?? (a.weitere && Object.keys(a.weitere).length > 0 ? "Bezüge der Zeilen 15 bis 21" : null)) : null;
  if (spaeter) return `${spaeter} (${monat}) bescheinigt OpenBuch für ${jahr} nicht. Gib die Bescheinigung in Mein ELSTER ab.`;
  // Über der BBG der KV (zugleich besondere Jahresarbeitsentgeltgrenze, § 6 Abs. 7 SGB V) kann die Versicherung freiwillig
  // sein; steht es nicht in den Stammdaten, bleibt es offen. Verglichen wird das Entgelt mit der Grenze, nicht mit der Bemessung: Im Übergangsbereich ist die beitragspflichtige
  // Einnahme kleiner als das Entgelt (§ 20 Abs. 2a SGB IV), ohne dass die Grenze erreicht wäre.
  const bbgKv = svBeschaeftigtJahr(jahr)?.werte.bbgKv;
  const ungeklaert = s.kv.art === "gesetzlich" && s.kv.freiwillig === undefined;
  if (s.art === "beschaeftigt" && (bbgKv === undefined || (ungeklaert && a.svBrutto > bbgKv))) {
    return `Im ${monat} liegt das Entgelt über der Beitragsbemessungsgrenze der Krankenversicherung; ob die Versicherung freiwillig ist (Zeilen 24 bis 26), weiß Haben nicht.`;
  }
  return null;
}

/** Zeile 1: Dauer des Dienstverhältnisses im Jahr, bei zwei Bescheinigungen ab dem ersten hier abgerechneten Monat */
function zeitraum(e: LstbEingabe, abrechnungen: readonly LstbAbrechnung[]): { von: string; bis: string } | null {
  const { jahr, vortrag } = e;
  const elstam = abrechnungen.filter((a) => !pauschal(a)).map((a) => a.monat);
  // Im Jahr nach dem Austritt steht der Monat der Zahlung da (BMF vom 05.09.2024, BStBl I S. 1255, Abschnitt III)
  if (jahrNachAustritt(e.austritt, jahr)) return { von: `${jahr}-${pad(elstam[0]!)}-01`, bis: letzterTag(jahr, elstam[0]!) };
  // Wechselt die Besteuerung im Jahr, gehört nur die Zeit nach den ELStAM hinein; ist aller Lohn pauschal besteuert, bleibt es bei der Dauer
  const wechsel = abrechnungen.some(pauschal) && !abrechnungen.every((a) => pauschalBesteuert(a.stammdaten));
  const [erster, letzter] = [Math.min(...elstam), Math.max(...elstam)];
  if (wechsel && abrechnungen.some((a) => pauschal(a) && a.monat > erster && a.monat < letzter)) return null;
  const beginn = [
    e.eintritt,
    `${jahr}-01-01`,
    ...(vortrag?.bescheinigung === "getrennt" && vortrag.bisMonat < 12 ? [`${jahr}-${pad(vortrag.bisMonat + 1)}-01`] : []),
    ...(wechsel && abrechnungen.some((a) => pauschal(a) && a.monat < erster) ? [`${jahr}-${pad(erster)}-01`] : []),
  ];
  const ende = [
    `${jahr}-12-31`,
    ...(e.austritt ? [e.austritt] : []),
    ...(wechsel && abrechnungen.some((a) => pauschal(a) && a.monat > letzter) ? [letzterTag(jahr, letzter)] : []),
  ];
  // Datumstexte JJJJ-MM-TT: der späteste Beginn und das früheste Ende
  return { von: beginn.sort().at(-1)!, bis: ende.sort()[0]! };
}

const namen = (monate: readonly number[]) => monate.map((m) => MONATE[m - 1]).join(", ");

/** Was in den Abrechnungen selbst gegen eine Bescheinigung spricht */
function einwand(e: LstbEingabe, abrechnungen: readonly LstbAbrechnung[]): LstbErgebnis | null {
  if (e.jahr < 2026 && e.unterbrechungen) {
    return { status: "nicht-unterstuetzt", meldung: `Den Großbuchstaben U überträgt OpenBuch für ${e.jahr} nicht. Gib die Bescheinigung in Mein ELSTER ab.` };
  }
  for (const a of abrechnungen.filter((x) => !pauschal(x))) {
    const grund = nichtUnterstuetzt(a, e.jahr);
    if (grund) return { status: "nicht-unterstuetzt", meldung: grund };
  }
  if (new Set(abrechnungen.map((a) => a.monat)).size !== abrechnungen.length) {
    return { status: "nicht-unterstuetzt", meldung: "Für einen Monat gibt es mehr als eine gültige Abrechnung." };
  }
  const nachAustritt = jahrNachAustritt(e.austritt, e.jahr) ? abrechnungen.filter((a) => !pauschal(a)).map((a) => a.monat) : [];
  if (nachAustritt.length > 1) {
    return {
      status: "nicht-unterstuetzt",
      meldung: `Nach dem Austritt gibt es ${e.jahr} Zahlungen in mehreren Monaten (${namen(nachAustritt)}). Jede braucht eine eigene Bescheinigung mit ihrem Monat; gib sie in Mein ELSTER ab.`,
    };
  }
  const doppelt = abrechnungen.find((a) => a.monat <= (e.vortrag?.bisMonat ?? 0));
  if (doppelt) {
    return { status: "offen", meldung: `Für ${MONATE[doppelt.monat - 1]} gibt es eine Abrechnung und einen Vortrag aus dem bisherigen Programm.` };
  }
  return null;
}

/** Fehlende Monate und Angaben, nachdem das Lohnkonto abgeschlossen ist */
function luecken(e: LstbEingabe, abrechnungen: readonly LstbAbrechnung[], erster: number, letzter: number): LstbErgebnis | null {
  const vorgetragen = e.vortrag?.bescheinigung === "gemeinsam" ? e.vortrag.bisMonat : 0;
  const fehlend = Array.from({ length: letzter - erster + 1 }, (_, i) => erster + i).filter(
    (m) => m > vorgetragen && !e.ohneLohn?.includes(m) && !abrechnungen.some((a) => a.monat === m),
  );
  if (fehlend.length > 0) {
    return {
      status: "offen",
      meldung: `Für ${namen(fehlend)} fehlt eine festgeschriebene Abrechnung. War die Person da ganz ohne Lohn, trag den Anlass ein, etwa Krankengeld oder Elternzeit.`,
    };
  }
  const ohneJahresbetrag = abrechnungen.filter(({ stammdaten: s }) => (s.freibetrag && !s.freibetragJahr) || (s.hinzurechnung && !s.hinzurechnungJahr));
  if (ohneJahresbetrag.length > 0) {
    return {
      status: "offen",
      meldung: `Der Jahresbetrag zum Freibetrag oder Hinzurechnungsbetrag fehlt (${namen(ohneJahresbetrag.map((a) => a.monat))}). Er steht in den ELStAM; trag ihn dort ein und rechne die Monate neu.`,
    };
  }
  return null;
}

/**
 * Die Lohnsteuerbescheinigung eines Arbeitnehmers für ein Jahr, oder warum es (noch) keine gibt. Fertig ist sie erst nach
 * Abschluss des Lohnkontos: am Ende des Jahres oder mit dem Austritt (§ 41b Abs. 1 Satz 1 EStG).
 */
export function lohnsteuerbescheinigung(e: LstbEingabe): LstbErgebnis {
  const { jahr } = e;
  const abrechnungen = [...e.abrechnungen].sort((a, b) => a.monat - b.monat);
  if (abrechnungen.length === 0) {
    if (e.entwuerfe.length > 0) return entwurfOffen(e.entwuerfe);
    return { status: "keine", meldung: `Für ${jahr} ist keine Abrechnung festgeschrieben.` };
  }
  const elstam = abrechnungen.filter((a) => !pauschal(a));
  if (elstam.length === 0) {
    return { status: "keine", meldung: "Pauschal besteuerter Arbeitslohn wird nicht bescheinigt (§ 41b Abs. 6 EStG)." };
  }
  const grund = einwand(e, abrechnungen);
  if (grund) return grund;
  const dauer = zeitraum(e, abrechnungen);
  if (!dauer) {
    return {
      status: "nicht-unterstuetzt",
      meldung: "Im Jahr wechselt die Besteuerung mehr als einmal zwischen pauschal und nach ELStAM; das bescheinigt OpenBuch nicht.",
    };
  }
  const { von, bis } = dauer;
  if (von.slice(0, 4) !== String(jahr) || bis.slice(0, 4) !== String(jahr) || von > bis) {
    return { status: "nicht-unterstuetzt", meldung: `Eintritt und Austritt passen nicht zu den Abrechnungen ${jahr}.` };
  }
  const ersterMonat = Number(von.slice(5, 7));
  const letzterMonat = Number(bis.slice(5, 7));
  // Einmaliges nach dem Austritt gehört in dieselbe Bescheinigung
  const ausserhalb = elstam.find((a) => a.monat < ersterMonat || (a.monat > letzterMonat && !a.nachAustritt));
  if (ausserhalb) return { status: "nicht-unterstuetzt", meldung: `Die Abrechnung für ${MONATE[ausserhalb.monat - 1]} liegt außerhalb der Beschäftigung.` };
  if (e.entwuerfe.length > 0) return entwurfOffen(e.entwuerfe);
  if (e.heute <= bis) {
    return {
      status: "offen",
      meldung: `Das Lohnkonto wird erst nach dem ${datumText(bis)} abgeschlossen; danach lässt sich bescheinigen (§ 41b Abs. 1 Satz 1 EStG).`,
    };
  }
  return luecken(e, abrechnungen, ersterMonat, letzterMonat) ?? { status: "bereit", werte: werteAus(e, elstam, dauer) };
}

/** JSON mit sortierten Schlüsseln: Postgres speichert jsonb in eigener Reihenfolge */
function kanonisch(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(kanonisch).join(",")}]`;
  if (wert && typeof wert === "object") {
    return `{${Object.keys(wert)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${kanonisch((wert as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(wert);
}

/** Stimmen zwei Bescheinigungen überein (auch aus der Datenbank gelesen)? Dann gibt es nichts zu korrigieren. */
export function lstbWerteGleich(a: LstbWerte, b: LstbWerte): boolean {
  // Einzelheiten der LSTMitteilung fehlen in älteren Vermerken; allein sie sind kein Grund für eine Korrektur
  const fehlt = (["aktivrenteMonate", "pkvVerlauf"] as const).filter((feld) => !(feld in a) || !(feld in b));
  const ohne = (w: LstbWerte) => Object.fromEntries(Object.entries(w).filter(([feld]) => !(fehlt as string[]).includes(feld)));
  return kanonisch(ohne(a)) === kanonisch(ohne(b));
}

/**
 * Frist der Übermittlung: letzter Tag im Februar des Folgejahres (§ 93c Abs. 1 Nr. 1 AO), verschoben auf den nächsten
 * Werktag (§ 108 Abs. 3 AO). Nach einem Austritt darf früher übermittelt werden, die Frist bleibt dieselbe.
 */
export function lstbFrist(jahr: number, bundesland: Bundesland | null): string {
  return naechsterWerktag(letzterTag(jahr + 1, 2), bundesland);
}

/**
 * Bundesweit eindeutige Kennung einer Mitteilung (KmId, höchstens 100 Zeichen aus Buchstaben, Satzzeichen und Ziffern,
 * allg_KmId_ab2020SType): aufgebaut wie in den Beispielen zur Schnittstelle („2025-LST-<IdNr>-<TTMMTTMM>-<StNr>-<OM>-NEU“),
 * dazu eine laufende Nummer je Arbeitgeber und Arbeitnehmer, damit auch nach einem Storno jede Mitteilung eine neue hat.
 */
export function lstbKmId(k: {
  jahr: number;
  idnr: string;
  von: string;
  bis: string;
  steuernummer13: string;
  ordnungsmerkmal: string;
  art: "Neu" | "Korrektur" | "Storno";
  nummer: number;
}): string {
  const ttmm = (iso: string) => `${iso.slice(8, 10)}${iso.slice(5, 7)}`;
  const art = { Neu: "NEU", Korrektur: "KOR", Storno: "STO" }[k.art];
  return `${k.jahr}-LST-${k.idnr}-${ttmm(k.von)}${ttmm(k.bis)}-${k.steuernummer13}-${k.ordnungsmerkmal}-${art}-${String(k.nummer).padStart(3, "0")}`;
}
