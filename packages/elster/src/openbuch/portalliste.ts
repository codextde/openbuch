import type { Abschnitt } from "@haben/core";
import { buildGewStXml, type GewStXmlInput } from "../gewst.ts";
import { buildKapEStAXml, type KapEStAInput } from "../kapesta.ts";
import { buildKstXml, type KstXmlInput } from "../kst.ts";

/*
 * Ausfülllisten für Mein ELSTER: Körperschaftsteuer, Gewerbesteuer und Kapitalertragsteuer ohne eigene Hersteller-ID.
 * Gelesen aus denselben Nutzdaten, die über ERiC gingen; so stimmen Werte und Rundung mit der Übermittlung überein.
 * Ohne Zeilennummern, weil sie sich an keinem öffentlichen Vordruck prüfen lassen: Das Formular-Management-System des Bundes
 * endet für Körperschaft- und Gewerbesteuer mit 2016, die Kapitalertragsteuer-Anmeldung fehlt dort (Stand 31.12.2026). Eine
 * falsche Nummer führte ins falsche Feld. Was ein Feld meint, steht in kst.ts, kst1f.ts, gewst.ts und kapesta.ts.
 */

type Art = "text" | "euro" | "cent" | "datum" | "janein" | "ankreuzen" | "rechtsform";
type Feld = readonly [name: string, art?: Art];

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
  E8000016: ["Erklärung zur Feststellung des steuerlichen Einlagekontos", "ankreuzen"],
  E8000101: ["Bezeichnung der Körperschaft"],
  E8000501: ["Ort der Geschäftsleitung"],
  E8000601: ["Ort des Sitzes"],
  E8001105: ["Rechtsform", "rechtsform"],
  E8002606: ["Erstes Wirtschaftsjahr vom"],
  E8002607: ["Erstes Wirtschaftsjahr bis"],
  E8000703: ["Im Veranlagungszeitraum neu gegründet", "janein"],
  E8001007: ["Unternehmen nach § 8 Abs. 9 KStG", "janein"],
  E8122111: ["Angaben gegenüber dem Vorjahr geändert", "janein"],
  E8122109: ["Steuernummer"],
  E8122110: ["Identifikationsnummer"],
  E8122101: ["Name"],
  E8122102: ["Straße und Hausnummer"],
  E8122103: ["Postleitzahl und Wohnort"],
  E8122104: ["Höhe der Beteiligung in Euro"],
  E8122105: ["Höhe der Beteiligung in Prozent"],
  E8122106: ["Besitzdauer von"],
  E8122107: ["Besitzdauer bis"],
  E8122601: ["Angaben zu den Anteilseignern gegenüber dem Vorjahr geändert", "janein"],
  E8000201: ["Wirtschaftsjahr vom"],
  E8000202: ["Wirtschaftsjahr bis"],
  E8002001: ["Jahresüberschuss oder Jahresfehlbetrag", "euro"],
  E8002602: ["Investitionsabzugsbeträge des Jahres (davon ab)", "euro"],
  E8002603: ["Investitionsabzugsbeträge von vor drei Jahren (dazu)", "euro"],
  E8002604: ["Investitionsabzugsbeträge von vor zwei Jahren (dazu)", "euro"],
  E8002605: ["Investitionsabzugsbeträge des Vorjahres (dazu)", "euro"],
  E8100301: ["Körperschaftsteuer (dazu)", "euro"],
  E8100501: ["Solidaritätszuschlag (dazu)", "euro"],
  E8100601: ["Kapitalertragsteuer auf vereinnahmte Kapitalerträge (dazu)", "euro"],
  E8100702: ["Gewerbesteuer (dazu)", "euro"],
  E8101301: ["Sonstige nicht abziehbare Aufwendungen (dazu)", "euro"],
  E8109901: ["Einkünfte aus Gewerbebetrieb", "euro"],
  E8004904: ["Einkünfte aus Gewerbebetrieb laut Anlage GK", "euro"],
  E8005401: ["Summe der Einkünfte", "euro"],
  E8006901: ["Gesamtbetrag der Einkünfte", "euro"],
  E8007001: ["Verlustabzug (davon ab)", "euro"],
  E8007501: ["Zu versteuerndes Einkommen", "euro"],
  E8007504: ["Davon mit dem Regelsteuersatz", "euro"],
  E8007502: ["Körperschaftsteuer 15 %", "euro"],
  E8007801: ["Verlustvortrag zum Schluss des Vorjahres", "euro"],
  E8008001: ["Verlust des Jahres (dazu)", "euro"],
  E8008102: ["Verlustrücktrag, 0 bei Verzicht (davon ab)", "euro"],
  E8008401: ["Zwischensumme vor dem Verlustabzug", "euro"],
  E8008501: ["Positiver Gesamtbetrag der Einkünfte", "euro"],
  E8008503: ["Zwischensumme der Einkünfte, Vorspalte", "euro"],
  E8008601: ["Abzug bis 1 Mio. Euro, Vorspalte", "euro"],
  E8008701: ["Zwischensumme der Einkünfte nach dem Abzug, Vorspalte", "euro"],
  E8008602: ["Abzug bis 1 Mio. Euro, Hauptspalte", "euro"],
  E8008702: ["Zwischensumme des Verlustvortrags nach dem Abzug, Hauptspalte", "euro"],
  E8008801: ["Weiterer Abzug nach der Mindestbesteuerung", "euro"],
  E8009201: ["Verlustvortrag zum Schluss des Jahres", "euro"],
  E8122710: ["Schädlicher Beteiligungserwerb nach § 8c KStG", "janein"],
  E8122801: ["Verträge mit Anteilseignern oder nahestehenden Personen", "janein"],
  E8123003: ["Vertragsart"],
  E8123004: ["Datum des Vertrags oder der letzten Änderung"],
  E8123005: ["Name des Vertragspartners"],
  E8123006: ["Höhe der Vergütung", "euro"],
  E8200905: ["Eintritt in die unbeschränkte Steuerpflicht"],
  E8200101: ["Wirtschaftsjahr vom"],
  E8200102: ["Wirtschaftsjahr bis"],
  E8122020: ["Art der Leistung"],
  E8122021: ["Datum des Gewinnverteilungsbeschlusses"],
  E8122022: ["Datum des Abflusses"],
  E8122023: ["Bruttobetrag der Leistung", "euro"],
  E8122024: ["Bescheinigte Minderung des Einlagekontos", "euro"],
  E8121406: ["Summe der Gewinnausschüttungen und sonstigen Leistungen", "euro"],
  E8200502: ["Erbrachte Leistungen ohne Rückzahlung von Nennkapital", "euro"],
  E8122003: ["Summe der bescheinigten Minderung", "euro"],
  E8122011: ["Bei mehreren Leistungen: mindestens eine Minderung bescheinigt", "janein"],
  E8201001: ["Eigenkapital laut Steuerbilanz", "euro"],
  E8201101: ["Nennkapital", "euro"],
  E8201201: ["Positiver Bestand des Einlagekontos", "euro"],
  E8201301: ["Ausschüttbarer Gewinn", "euro"],
  E8240102: ["Einlagekonto bei Eintritt in die Steuerpflicht", "euro"],
  E8240104: ["Sonderausweis bei Eintritt in die Steuerpflicht", "euro"],
  E8240103: ["Einlagekonto zum Schluss des Vorjahres", "euro"],
  E8240201: ["Sonderausweis zum Schluss des Vorjahres", "euro"],
  E8241717: ["Zwischensumme des Einlagekontos", "euro"],
  E8240302: ["Erbrachte Leistungen, Übertrag", "euro"],
  E8240401: ["Ausschüttbarer Gewinn, Übertrag", "euro"],
  E8240501: ["Leistungen über dem ausschüttbaren Gewinn", "euro"],
  E8242201: ["Abzug vom Einlagekonto bei einer Leistung", "euro"],
  E8242202: ["Abzug vom Einlagekonto bei mehreren Leistungen", "euro"],
  E8245601: ["Endbestand des Einlagekontos", "euro"],
  E8245602: ["Endbestand des Sonderausweises", "euro"],
};

const GEWST: Record<string, Feld> = {
  E4000101: ["Unternehmen oder Firma"],
  E4000201: ["Gegenstand des Unternehmens"],
  E4000501: ["Rechtsform", "rechtsform"],
  E4001506: ["Betriebsstätten in mehreren Gemeinden", "janein"],
  E4001507: ["Betriebsstätte erstreckt sich über mehrere Gemeinden", "janein"],
  E4001102: ["Einzige Betriebsstätte im Jahr in eine andere Gemeinde verlegt", "janein"],
  E4001110: ["Postleitzahl der einzigen Betriebsstätte"],
  E4001111: ["Ort der einzigen Betriebsstätte"],
  E4001703: ["Gewinn aus Gewerbebetrieb", "euro"],
  E4003202: ["Entgelte für Schulden", "euro"],
  E4003302: ["Renten und dauernde Lasten", "euro"],
  E4003407: ["Gewinnanteile stiller Gesellschafter", "euro"],
  E4003502: ["Miete und Leasing für bewegliche Wirtschaftsgüter", "euro"],
  E4004402: ["Miete und Leasing für Elektrofahrzeuge, Hybridfahrzeuge und Fahrräder", "euro"],
  E4003602: ["Miete und Pacht für unbewegliche Wirtschaftsgüter", "euro"],
  E4003703: ["Befristete Überlassung von Rechten", "euro"],
  E4004103: ["Darin Vergütungen an beschränkt Steuerpflichtige (§ 50a EStG)", "euro"],
  E4008701: ["Als Betriebsausgabe erfasste Grundsteuer", "euro"],
  E4014801: ["Vortragsfähiger Gewerbeverlust des Vorjahres", "euro"],
};

const KAPESTA: Record<string, Feld> = {
  AnmZtr: ["Zeitpunkt der Anmeldung (Zufluss)", "datum"],
  KapESch25: ["Kapitalerträge mit 25 %", "euro"],
  KapESch25St: ["Kapitalertragsteuer", "cent"],
  KapESch25Sz: ["Solidaritätszuschlag", "cent"],
  KapESch25StSum: ["Kapitalertragsteuer, Ergebnis", "cent"],
  KapESch25SzSum: ["Solidaritätszuschlag, Ergebnis", "cent"],
  GewVertBeschlDat: ["Datum des Gewinnverteilungsbeschlusses", "datum"],
  GewVertBeschlBet: ["Betrag laut Gewinnverteilungsbeschluss", "euro"],
  GewVertBeschlTag: ["Im Beschluss bestimmter Tag der Auszahlung", "datum"],
  TagNachBeschl: ["Tag nach der Beschlussfassung", "datum"],
  KapESchStSum: ["Kapitalertragsteuer gesamt", "euro"],
  KapESchSzSum: ["Solidaritätszuschlag gesamt", "cent"],
  KSum: ["Kirchensteuer gesamt", "cent"],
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
    abschnitt.felder.push({ name: feld[0], wert: eingabe(wert, feld[1]) });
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
    (name === "KSum" ? kirche : anmeldung).felder.push({ name: feld[0], wert: eingabe(wert, feld[1]) });
  }
  return kirche.felder.length > 0 ? [anmeldung, kirche] : [anmeldung];
}
