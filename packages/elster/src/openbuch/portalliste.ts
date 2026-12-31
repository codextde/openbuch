import type { Abschnitt } from "@haben/core";
import { buildGewStXml, type GewStXmlInput } from "../gewst.ts";
import { buildKapEStAXml, type KapEStAInput } from "../kapesta.ts";
import { buildKstXml, type KstXmlInput } from "../kst.ts";

/*
 * Ausfülllisten für Mein ELSTER: Körperschaftsteuer, Gewerbesteuer und Kapitalertragsteuer ohne eigene Hersteller-ID.
 * Gelesen aus denselben Nutzdaten, die über ERiC gingen; so stimmen Werte und Rundung mit der Übermittlung überein.
 * Zeilen und Sinn der Felder aus den Jahresdokumentationen E30 2025 und 2026, E20 2024 und 2025 und KapEStA 2026 und 2027
 * (ERiC 45.2.6.0, Spalten Vordruckzeile und Drucktext); in den Jahren unterscheiden sich die Zeilen nicht.
 */

type Art = "text" | "euro" | "cent" | "datum" | "janein" | "ankreuzen" | "rechtsform";
type Feld = readonly [zeile: string, name: string, art?: Art];

const ANLAGE: Record<string, string> = {
  KSt1: "Hauptvordruck KSt 1",
  GK: "Anlage GK",
  ZVE: "Anlage ZVE",
  Verluste: "Anlage Verluste",
  WA: "Anlage WA",
  KSt1F: "Anlage KSt 1 F",
  GewSt1A: "Hauptvordruck GewSt 1 A",
};

/** Abschnitte, die je Anteilseigner, Vertrag oder Leistung einmal vorkommen */
const MEHRFACH: Record<string, string> = { KSt1: "Anteilseigner", WA: "Vertrag", KSt1F: "Leistung" };

const RECHTSFORM: Record<string, string> = { "270": "GbR", "271": "eingetragene GbR", "350": "GmbH", "370": "UG (haftungsbeschränkt)" };

const KST: Record<string, Feld> = {
  E8000016: ["", "Erklärung zur Feststellung des steuerlichen Einlagekontos", "ankreuzen"],
  E8000101: ["1", "Bezeichnung der Körperschaft"],
  E8000501: ["6", "Ort der Geschäftsleitung"],
  E8000601: ["7", "Ort des Sitzes"],
  E8001105: ["9", "Rechtsform", "rechtsform"],
  E8002606: ["14", "Erstes Wirtschaftsjahr vom"],
  E8002607: ["14", "Erstes Wirtschaftsjahr bis"],
  E8000703: ["14a", "Im Veranlagungszeitraum neu gegründet", "janein"],
  E8001007: ["17", "Unternehmen nach § 8 Abs. 9 KStG", "janein"],
  E8122111: ["21a", "Angaben gegenüber dem Vorjahr geändert", "janein"],
  E8122109: ["22", "Steuernummer"],
  E8122110: ["22a", "Identifikationsnummer"],
  E8122101: ["22c", "Name"],
  E8122102: ["22d", "Straße und Hausnummer"],
  E8122103: ["22e", "Postleitzahl und Wohnort"],
  E8122104: ["23", "Höhe der Beteiligung in Euro"],
  E8122105: ["23a", "Höhe der Beteiligung in Prozent"],
  E8122106: ["23b", "Besitzdauer von"],
  E8122107: ["23b", "Besitzdauer bis"],
  E8122601: ["27", "Angaben zu den Anteilseignern gegenüber dem Vorjahr geändert", "janein"],
  E8000201: ["2", "Wirtschaftsjahr vom"],
  E8000202: ["2", "Wirtschaftsjahr bis"],
  E8002001: ["11", "Jahresüberschuss oder Jahresfehlbetrag", "euro"],
  E8002602: ["67", "Investitionsabzugsbeträge des Jahres (davon ab)", "euro"],
  E8002603: ["70", "Investitionsabzugsbeträge von vor drei Jahren (dazu)", "euro"],
  E8002604: ["71", "Investitionsabzugsbeträge von vor zwei Jahren (dazu)", "euro"],
  E8002605: ["72", "Investitionsabzugsbeträge des Vorjahres (dazu)", "euro"],
  E8100301: ["81", "Körperschaftsteuer (dazu)", "euro"],
  E8100501: ["82", "Solidaritätszuschlag (dazu)", "euro"],
  E8100601: ["83", "Kapitalertragsteuer auf vereinnahmte Kapitalerträge (dazu)", "euro"],
  E8100702: ["84", "Gewerbesteuer (dazu)", "euro"],
  E8101301: ["90", "Sonstige nicht abziehbare Aufwendungen (dazu)", "euro"],
  E8109901: ["300", "Einkünfte aus Gewerbebetrieb", "euro"],
  E8004904: ["2", "Einkünfte aus Gewerbebetrieb laut Anlage GK, Zeile 300", "euro"],
  E8005401: ["32", "Summe der Einkünfte", "euro"],
  E8006901: ["53", "Gesamtbetrag der Einkünfte", "euro"],
  E8007001: ["56", "Verlustabzug (davon ab)", "euro"],
  E8007501: ["70", "Zu versteuerndes Einkommen", "euro"],
  E8007504: ["71", "Davon mit dem Regelsteuersatz", "euro"],
  E8007502: ["71", "Körperschaftsteuer 15 %", "euro"],
  E8007801: ["11", "Verlustvortrag zum Schluss des Vorjahres", "euro"],
  E8008001: ["19", "Verlust des Jahres (dazu)", "euro"],
  E8008102: ["20", "Verlustrücktrag, 0 bei Verzicht (davon ab)", "euro"],
  E8008401: ["21", "Zwischensumme", "euro"],
  E8008501: ["22", "Positiver Gesamtbetrag der Einkünfte", "euro"],
  E8008503: ["24", "Zwischensumme", "euro"],
  E8008601: ["25", "Abzug bis 1 Mio. Euro, Vorspalte", "euro"],
  E8008701: ["26", "Zwischensumme, Vorspalte", "euro"],
  E8008602: ["25", "Abzug bis 1 Mio. Euro, Hauptspalte", "euro"],
  E8008702: ["26", "Zwischensumme, Hauptspalte", "euro"],
  E8008801: ["27", "Weiterer Abzug nach der Mindestbesteuerung", "euro"],
  E8009201: ["28", "Verlustvortrag zum Schluss des Jahres", "euro"],
  E8122710: ["11a", "Schädlicher Beteiligungserwerb nach § 8c KStG", "janein"],
  E8122801: ["15", "Verträge mit Anteilseignern oder nahestehenden Personen", "janein"],
  E8123003: ["16", "Vertragsart"],
  E8123004: ["16", "Datum des Vertrags oder der letzten Änderung"],
  E8123005: ["16", "Name des Vertragspartners"],
  E8123006: ["16", "Höhe der Vergütung", "euro"],
  E8200905: ["1", "Eintritt in die unbeschränkte Steuerpflicht"],
  E8200101: ["2", "Wirtschaftsjahr vom"],
  E8200102: ["2", "Wirtschaftsjahr bis"],
  E8122020: ["3", "Art der Leistung"],
  E8122021: ["4", "Datum des Gewinnverteilungsbeschlusses"],
  E8122022: ["4", "Datum des Abflusses"],
  E8122023: ["5", "Bruttobetrag der Leistung", "euro"],
  E8122024: ["6", "Bescheinigte Minderung des Einlagekontos", "euro"],
  E8121406: ["7", "Summe der Gewinnausschüttungen und sonstigen Leistungen", "euro"],
  E8200502: ["11", "Erbrachte Leistungen ohne Rückzahlung von Nennkapital", "euro"],
  E8122003: ["12", "Summe der bescheinigten Minderung", "euro"],
  E8122011: ["13", "Bei mehreren Leistungen: mindestens eine Minderung bescheinigt", "janein"],
  E8201001: ["17", "Eigenkapital laut Steuerbilanz", "euro"],
  E8201101: ["18", "Nennkapital", "euro"],
  E8201201: ["19", "Positiver Bestand des Einlagekontos", "euro"],
  E8201301: ["20", "Ausschüttbarer Gewinn", "euro"],
  E8240102: ["40", "Einlagekonto bei Eintritt in die Steuerpflicht", "euro"],
  E8240104: ["41", "Sonderausweis bei Eintritt in die Steuerpflicht", "euro"],
  E8240103: ["42", "Einlagekonto zum Schluss des Vorjahres", "euro"],
  E8240201: ["43", "Sonderausweis zum Schluss des Vorjahres", "euro"],
  E8241717: ["46", "Zwischensumme", "euro"],
  E8240302: ["47", "Erbrachte Leistungen laut Zeile 11", "euro"],
  E8240401: ["48", "Ausschüttbarer Gewinn laut Zeile 20", "euro"],
  E8240501: ["49", "Summe", "euro"],
  E8242201: ["50", "Abzug vom Einlagekonto bei einer Leistung", "euro"],
  E8242202: ["51", "Abzug vom Einlagekonto bei mehreren Leistungen", "euro"],
  E8245601: ["152", "Endbestand des Einlagekontos", "euro"],
  E8245602: ["152", "Endbestand des Sonderausweises", "euro"],
};

const GEWST: Record<string, Feld> = {
  E4000101: ["3", "Unternehmen oder Firma"],
  E4000201: ["4", "Gegenstand des Unternehmens"],
  E4000501: ["14", "Rechtsform", "rechtsform"],
  E4001506: ["26", "Betriebsstätten in mehreren Gemeinden", "janein"],
  E4001507: ["27", "Betriebsstätte erstreckt sich über mehrere Gemeinden", "janein"],
  E4001102: ["28", "Einzige Betriebsstätte im Jahr in eine andere Gemeinde verlegt", "janein"],
  E4001110: ["31", "Postleitzahl der einzigen Betriebsstätte"],
  E4001111: ["32", "Ort der einzigen Betriebsstätte"],
  E4001703: ["39", "Gewinn aus Gewerbebetrieb", "euro"],
  E4003202: ["50", "Entgelte für Schulden", "euro"],
  E4003302: ["51", "Renten und dauernde Lasten", "euro"],
  E4003407: ["52", "Gewinnanteile stiller Gesellschafter", "euro"],
  E4003502: ["53", "Miete und Leasing für bewegliche Wirtschaftsgüter", "euro"],
  E4004402: ["54", "Miete und Leasing für Elektrofahrzeuge, Hybridfahrzeuge und Fahrräder", "euro"],
  E4003602: ["55", "Miete und Pacht für unbewegliche Wirtschaftsgüter", "euro"],
  E4003703: ["56", "Befristete Überlassung von Rechten", "euro"],
  E4004103: ["57", "Darin Vergütungen an beschränkt Steuerpflichtige (§ 50a EStG)", "euro"],
  E4008701: ["87", "Als Betriebsausgabe erfasste Grundsteuer", "euro"],
  E4014801: ["148", "Vortragsfähiger Gewerbeverlust des Vorjahres", "euro"],
};

const KAPESTA: Record<string, Feld> = {
  AnmZtr: ["8", "Zeitpunkt der Anmeldung (Zufluss)", "datum"],
  KapESch25: ["22", "Kapitalerträge mit 25 %", "euro"],
  KapESch25St: ["22", "Kapitalertragsteuer", "cent"],
  KapESch25Sz: ["22", "Solidaritätszuschlag", "cent"],
  KapESch25StSum: ["25", "Kapitalertragsteuer, Ergebnis der Zeilen 22 bis 24", "cent"],
  KapESch25SzSum: ["25", "Solidaritätszuschlag, Ergebnis der Zeilen 22 bis 24", "cent"],
  GewVertBeschlDat: ["27", "Datum des Gewinnverteilungsbeschlusses", "datum"],
  GewVertBeschlBet: ["27", "Betrag laut Gewinnverteilungsbeschluss", "euro"],
  GewVertBeschlTag: ["27", "Im Beschluss bestimmter Tag der Auszahlung", "datum"],
  TagNachBeschl: ["27", "Tag nach der Beschlussfassung", "datum"],
  KapESchStSum: ["34", "Kapitalertragsteuer gesamt", "euro"],
  KapESchSzSum: ["34", "Solidaritätszuschlag gesamt", "cent"],
  KSum: ["69", "Kirchensteuer gesamt", "cent"],
};

const ZEICHEN: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };

/** Beträge ohne Tausenderpunkt und Währung, wie sie das Formular annimmt */
function eingabe(wert: string, art: Art = "text"): string {
  switch (art) {
    case "cent":
      return wert.replace(".", ",");
    case "datum":
      return wert.replace(/^(\d{4})(\d{2})(\d{2})$/, "$3.$2.$1");
    case "janein":
      return wert === "1" ? "Ja" : "Nein";
    case "ankreuzen":
      return "Ankreuzen";
    case "rechtsform":
      return RECHTSFORM[wert] ?? wert;
    default:
      return wert.replace(/&(?:lt|gt|quot|apos|amp);/g, (z) => ZEICHEN[z]!);
  }
}

/** Blätter des XML mit ihrem Pfad, in der Reihenfolge des Vordrucks */
function* blaetter(xml: string): Generator<{ pfad: string[]; name: string; wert: string; block: number }> {
  const pfad: string[] = [];
  /** Stellen im XML, an denen ein Block „Einzel“ beginnt */
  const bloecke: number[] = [];
  for (const treffer of xml.matchAll(/<(\/?)([A-Za-z_][\w.-]*)(?:\s[^<>]*?)?(\/?)>([^<]*)/g)) {
    const [, zu, name, selbst, wert] = treffer;
    if (zu) {
      pfad.pop();
      continue;
    }
    if (selbst) continue;
    if (name === "Einzel") bloecke.push(treffer.index);
    if (wert?.trim()) yield { pfad: [...pfad], name: name!, wert: wert.trim(), block: bloecke.length };
    pfad.push(name!);
  }
}

/**
 * Die Vordrucke eines XML als Abschnitte. Ein Feld ohne Eintrag in `felder` ist ein Fehler im Programm: Es ginge an ELSTER,
 * stünde aber nicht in der Liste.
 */
function abschnitte(xml: string, wurzel: "E30" | "E20", felder: Record<string, Feld>): Abschnitt[] {
  const liste = new Map<string, Abschnitt>();
  /** Je Anlage ihre Blöcke „Einzel“, in der Reihenfolge des XML */
  const bloecke = new Map<string, Set<number>>();
  for (const { pfad, name, wert, block } of blaetter(xml.slice(xml.indexOf(`<${wurzel} `)))) {
    if (!/^E\d{7}$/.test(name)) continue;
    const anlage = pfad[1]!;
    if (!(anlage in ANLAGE)) continue;
    const feld = felder[name];
    if (!feld) throw new Error(`Ausfüllliste: Feld ${name} fehlt`);
    const einzel = pfad.includes("Einzel");
    if (einzel) bloecke.set(anlage, (bloecke.get(anlage) ?? new Set()).add(block));
    const titel = einzel ? `${ANLAGE[anlage]}: ${MEHRFACH[anlage]} ${bloecke.get(anlage)!.size}` : ANLAGE[anlage]!;
    const abschnitt = liste.get(titel) ?? { titel, felder: [] };
    liste.set(titel, abschnitt);
    abschnitt.felder.push({ name: feld[0] ? `Zeile ${feld[0]}: ${feld[1]}` : feld[1], wert: eingabe(wert, feld[2]) });
  }
  return [...liste.values()];
}

/** Für die Liste reicht irgendeine Kennung: Der Umschlag der Sendung steht nicht darin */
const OHNE_SENDUNG = { herstellerId: "00000", test: true } as const;

export function kstPortalliste(input: Omit<KstXmlInput, "herstellerId" | "test">): Abschnitt[] {
  return abschnitte(buildKstXml({ ...input, ...OHNE_SENDUNG }), "E30", KST);
}

export function gewstPortalliste(input: Omit<GewStXmlInput, "herstellerId" | "test">): Abschnitt[] {
  return abschnitte(buildGewStXml({ ...input, ...OHNE_SENDUNG }), "E20", GEWST);
}

export function kapestPortalliste(input: Omit<KapEStAInput, "herstellerId" | "test">): Abschnitt[] {
  const xml = buildKapEStAXml({ ...input, ...OHNE_SENDUNG });
  const anmeldung: Abschnitt = { titel: "Kapitalertragsteuer-Anmeldung", felder: [] };
  const kirche: Abschnitt = { titel: "Kirchensteuer", felder: [] };
  const beginn = xml.lastIndexOf("<KapEStA ");
  for (const { pfad, name, wert } of blaetter(xml.slice(beginn, xml.indexOf("</KapEStA>", beginn)))) {
    const religion = /^K(\d{6})$/.exec(name);
    if (religion) {
      kirche.felder.push({ name: `Religionsschlüssel ${religion[1]}`, wert: eingabe(wert, "cent") });
      continue;
    }
    // Steuernummer, Art der Anmeldung und Anschrift füllt Mein ELSTER aus dem Profil oder dem ersten Bildschirm
    const feld = KAPESTA[name];
    if (!feld || pfad.includes("Schuldner")) continue;
    (name === "KSum" ? kirche : anmeldung).felder.push({ name: `Zeile ${feld[0]}: ${feld[1]}`, wert: eingabe(wert, feld[2]) });
  }
  return kirche.felder.length > 0 ? [anmeldung, kirche] : [anmeldung];
}
