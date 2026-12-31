import type { Cents } from "@haben/core";
import { checkSteuernummer13, ElsterEingabeError, elsterXml, escapeXml, TEST_HERSTELLER_ID } from "./xml.ts";

/*
 * ELStAM: Mitarbeiter bei der Steuerdatenbank an- und abmelden und deren Antwort lesen (Verfahren ElsterLohn2, § 39e EStG).
 * Nachrichten nach ArbeitnehmerAnmeldenRequest-v2.xsd und ArbeitnehmerAbmeldenRequest-v2.xsd mit den Beispielen dazu, Antwort
 * nach Aenderungsliste-v2.xsd: Bestätigung einer An- oder Abmeldung, Monatsliste und Bruttoliste haben denselben Aufbau.
 *
 * Eine Nachricht trägt den Testmerker 700000001, außer sie ist ausdrücklich echt; dann braucht sie die eigene Hersteller-ID.
 * Antworten liegen nach höchstens fünf Werktagen zur Abholung bereit (openbuch/elstam-abholen.ts).
 */

export const ELSTAM_TESTMERKER = "700000001";
const NS = "http://finkonsens.de/lavendel/datenuebermittler";

export interface ElstamPerson {
  idnr: string;
  /** JJJJ-MM-TT */
  geburtsdatum: string;
  /** Tag, ab dem der Arbeitgeber die Merkmale braucht; bei der Abmeldung der aus der Anmeldung */
  refDatum: string;
}

export type ElstamAuftrag =
  | (ElstamPerson & { art: "anmeldung"; beschaeftigungsbeginn: string; hauptarbeitgeber: boolean; gewuenschterFreibetrag?: Cents })
  | (ElstamPerson & { art: "abmeldung"; ende: string });

export interface ElstamKopf {
  /** Steuernummer der Betriebsstätte, 13-stellig */
  steuernummer13: string;
  datenlieferant: string;
  produktVersion: string;
  /** Ohne `echt` ein Testfall; ohne eigene Hersteller-ID nur für die Simulation */
  herstellerId?: string;
  echt?: boolean;
}

const tag = (iso: string) => iso.replaceAll("-", "");
const attribute = (werte: Record<string, string | undefined>) =>
  Object.entries(werte)
    .filter(([, wert]) => wert !== undefined)
    .map(([name, wert]) => `${name}="${escapeXml(wert!)}"`)
    .join(" ");

function person(a: ElstamAuftrag): string {
  const gemeinsam = { idnr: a.idnr, gebdat: tag(a.geburtsdatum), refDatumAG: tag(a.refDatum) };
  if (a.art === "abmeldung") return `<ArbeitnehmerAb ${attribute({ ...gemeinsam, abmeldeDatum: tag(a.ende) })}/>`;
  const freibetrag = a.gewuenschterFreibetrag;
  if (freibetrag !== undefined && a.hauptarbeitgeber) throw new ElsterEingabeError("Einen gewünschten Freibetrag gibt es nur im Nebenarbeitsverhältnis.");
  return `<ArbeitnehmerAn ${attribute({
    ...gemeinsam,
    beschaeftigungsbeginn: tag(a.beschaeftigungsbeginn),
    istHauptarbeitgeber: String(a.hauptarbeitgeber),
    ...(freibetrag === undefined ? {} : { gewuenschterFreibetrag: String(Math.ceil(freibetrag / 100)) }),
  })}/>`;
}

/** Nachricht für eine Person. Ohne das Ziel CS im TransferHeader erreicht sie die ELStAM nicht (Schnittstellenbeschreibung LAVENDEL 2.0.1) */
export function buildElstamXml(kopf: ElstamKopf, auftrag: ElstamAuftrag): string {
  checkSteuernummer13(kopf.steuernummer13);
  if (kopf.echt && (!kopf.herstellerId || kopf.herstellerId === TEST_HERSTELLER_ID))
    throw new ElsterEingabeError("Echt meldet nur, wer eine eigene Hersteller-ID hat.");
  const [datenArt, name] = auftrag.art === "anmeldung" ? ["DUeAnmelden", "ArbeitnehmerAnmeldenRequest"] : ["DUeAbmelden", "ArbeitnehmerAbmeldenRequest"];
  const nutzdaten = [`<${name} xmlns="${NS}/${name.toLowerCase()}/v2" stnrAG="${kopf.steuernummer13}">`, person(auftrag), `</${name}>`];
  return elsterXml(
    {
      verfahren: "ElsterLohn2",
      datenArt,
      testmerker: kopf.echt ? undefined : ELSTAM_TESTMERKER,
      ziel: "CS",
      herstellerId: kopf.herstellerId ?? TEST_HERSTELLER_ID,
      datenlieferant: kopf.datenlieferant,
    },
    [{ ticket: "1", empfaenger: { id: "L", wert: "CS" }, produktVersion: kopf.produktVersion, nutzdaten }],
  );
}

// ------------------------------------------------------------------ Antwort

/** Merkmale einer Person ab einem Tag; Beträge in Cent, Kinderfreibeträge und Faktor in Tausendsteln wie in den Stammdaten */
export interface ElstamMerkmale {
  gueltigAb: string;
  steuerklasse: number;
  faktor: number;
  kinderfreibetraege: number;
  /** Zweistelliger Schlüssel der Religion, null ohne Kirchensteuer */
  konfession: string | null;
  konfessionPartner: string | null;
  freibetrag: Cents;
  freibetragJahr: Cents;
  hinzurechnung: Cents;
  hinzurechnungJahr: Cents;
}

/** Monatsbeiträge zur privaten Kranken- und Pflegeversicherung (§ 39 Abs. 4 Nr. 4 EStG) */
export interface ElstamBeitraege {
  gueltigAb: string;
  gueltigBis: string;
  kvZuschuss: Cents;
  kvVorsorge: Cents;
  pvZuschuss: Cents;
  pvVorsorge: Cents;
}

export interface ElstamHinweis {
  code: string;
  text: string;
  typ: "INFORMATION" | "ABLEHNUNG" | "FEHLER";
  /** Tag, auf den sich der Hinweis bezieht, etwa das neue Referenzdatum */
  datum?: string | undefined;
}

export interface ElstamListenperson {
  idnr: string;
  /** Referenzdatum, mit dem die Beschäftigung bei den ELStAM steht; die Abmeldung muss es nennen */
  refDatum?: string | undefined;
  merkmale: ElstamMerkmale[];
  beitraege: ElstamBeitraege[];
  hinweise: ElstamHinweis[];
}

export interface ElstamListe {
  art: string;
  /** Transferticket der An- oder Abmeldung, auf die eine Bestätigung antwortet */
  transferTicket: string;
  /** JJJJMMNNN: Listenmonat und Nummer der Teilliste */
  laufendeNummer: string;
  anzahlTeillisten: number;
  personen: ElstamListenperson[];
  hinweise: ElstamHinweis[];
}

const entmaskiert = (s: string) =>
  s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
const attr = (kopf: string, name: string): string | undefined => {
  const treffer = new RegExp(`\\s${name}="([^"]*)"`).exec(kopf)?.[1];
  return treffer === undefined ? undefined : entmaskiert(treffer);
};
/** Elemente eines Namens mit Kopf und Inhalt, mit oder ohne Präfix */
const elemente = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"))].map((m) => ({
    kopf: m[1] ?? "",
    inhalt: m[2] ?? "",
  }));

function pflicht(kopf: string | undefined, name: string, muster: RegExp): string {
  const wert = kopf === undefined ? undefined : attr(kopf, name);
  if (wert === undefined || !muster.test(wert)) throw new ElsterEingabeError(`In der Antwort der Steuerdatenbank fehlt „${name}“ oder ist ungültig.`);
  return wert;
}
const iso = (t: string) => t.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
const DATUM = /^\d{8}$/;
const euro = (kopf: string | undefined, name: string): Cents => (kopf === undefined ? 0 : Number(pflicht(kopf, name, /^\d{1,9}$/)) * 100);
const konfession = (kopf: string | undefined): string | null => {
  const wert = kopf === undefined ? "--" : pflicht(kopf, "konfession", /^(--|[a-z]{2})$/);
  return wert === "--" ? null : wert;
};

function merkmale({ kopf, inhalt }: { kopf: string; inhalt: string }): ElstamMerkmale {
  const erstes = (name: string) => elemente(inhalt, name)[0]?.kopf;
  const faktor = Number(pflicht(erstes("Faktor"), "wert", /^\d{1,3}$/));
  return {
    gueltigAb: iso(pflicht(kopf, "gueltigAb", DATUM)),
    steuerklasse: Number(pflicht(erstes("Steuerklasse"), "nummer", /^[1-6]$/)),
    faktor: faktor === 0 ? 1000 : faktor,
    kinderfreibetraege: Math.round(Number(pflicht(erstes("Kinderfreibetrag"), "anzahl", /^\d{1,2}(\.\d)?$/)) * 1000),
    konfession: konfession(erstes("Kirchensteuer")),
    konfessionPartner: konfession(erstes("KirchensteuerPartner")),
    freibetrag: euro(erstes("Freibetrag"), "monat"),
    freibetragJahr: euro(erstes("Freibetrag"), "jahr"),
    hinzurechnung: euro(erstes("Hinzurechnungsbetrag"), "monat"),
    hinzurechnungJahr: euro(erstes("Hinzurechnungsbetrag"), "jahr"),
  };
}

/** Die Beiträge kommen in vollen Euro, aufgerundet (BMF-Schreiben vom 3.6.2025, Rn. 34) */
const beitraege = ({ kopf, inhalt }: { kopf: string; inhalt: string }): ElstamBeitraege[] => {
  const jahr = pflicht(kopf, "Besteuerungszeitraum", /^\d{4}$/);
  const monat = (k: string, name: string) => `${jahr}-${pflicht(k, name, /^\d{1,2}$/).padStart(2, "0")}`;
  return elemente(inhalt, "KVPVBeitraege").map((b) => {
    const betrag = (name: string) => euro(elemente(b.inhalt, name)[0]?.kopf, "monatsBeitrag");
    return {
      gueltigAb: monat(b.kopf, "gueltigAb"),
      gueltigBis: monat(b.kopf, "gueltigBis"),
      kvZuschuss: betrag("KVZuschuss"),
      kvVorsorge: betrag("KVVorsorge"),
      pvZuschuss: betrag("PVZuschuss"),
      pvVorsorge: betrag("PVVorsorge"),
    };
  });
};

/** Ein optionaler Tag; er kann fehlen oder ohne Wert kommen */
const tagOder = (kopf: string, name: string): string | undefined => {
  const wert = attr(kopf, name) ?? "";
  return DATUM.test(wert) ? iso(wert) : undefined;
};

const hinweise = (xml: string, name: string): ElstamHinweis[] =>
  elemente(xml, name).map(({ kopf }) => ({
    code: attr(kopf, "code") ?? "",
    text: attr(kopf, "message") ?? "",
    typ: pflicht(kopf, "type", /^(INFORMATION|ABLEHNUNG|FEHLER)$/) as ElstamHinweis["typ"],
    datum: tagOder(kopf, "datum"),
  }));

/** Die Firma soll eine andere Steuernummer verwenden; sie steht in einem eigenen Attribut */
export const STEUERNUMMERHINWEIS = "551000009";
const steuernummerhinweise = (xml: string): ElstamHinweis[] =>
  elemente(xml, "Steuernummerhinweis").map(({ kopf }) => ({
    code: STEUERNUMMERHINWEIS,
    text: `${attr(kopf, "message") ?? ""}: ${attr(kopf, "steuernummer") ?? ""}`,
    typ: "INFORMATION",
  }));

/**
 * ELSTER liefert die Listen je Zertifikat, nicht je Firma: `stnrAG` sagt, wessen Beschäftigte ein Block nennt. Behält nur die
 * Blöcke der genannten Steuernummern, in deren Folge; alles andere verschwindet, bevor es jemand liest, speichert oder
 * protokolliert. Ohne einen eigenen Block bleiben Art und Nummer der Liste.
 */
export function eigeneBloecke(xml: string, steuernummern: readonly string[]): { xml: string; fremd: "nichts" | "teils" | "alles" } {
  const liste = elemente(xml, "Aenderungsliste")[0];
  if (!liste) return { xml: "", fremd: "nichts" };
  const bloecke = elemente(liste.inhalt, "Arbeitgeber").map((b) => ({ ...b, stelle: steuernummern.indexOf(attr(b.kopf, "stnrAG") ?? "") }));
  const eigene = bloecke.filter((b) => b.stelle >= 0).sort((a, b) => a.stelle - b.stelle);
  const fremd = eigene.length === 0 && liste.inhalt.trim() !== "" ? "alles" : eigene.length < bloecke.length ? "teils" : "nichts";
  // Die Nummer des Absenders gehört zum Zertifikat, das Ticket zu dessen Meldung
  const kopf = liste.kopf.replace(fremd === "alles" ? /\s(stnrDUe|transferTicket)="[^"]*"/g : /\sstnrDUe="[^"]*"/g, "");
  return { xml: `<Aenderungsliste${kopf}>${eigene.map((b) => `<Arbeitgeber${b.kopf}>${b.inhalt}</Arbeitgeber>`).join("")}</Aenderungsliste>`, fremd };
}

/** Liest eine Änderungsliste (Bestätigungs-, Monats- oder Bruttoliste) */
export function parseAenderungsliste(xml: string): ElstamListe {
  const liste = elemente(xml, "Aenderungsliste")[0];
  if (!liste) throw new ElsterEingabeError("Die Datei ist keine Änderungsliste der ELStAM.");
  return {
    art: attr(liste.kopf, "art") ?? "",
    transferTicket: attr(liste.kopf, "transferTicket") ?? "",
    laufendeNummer: attr(liste.kopf, "laufendeNummer") ?? "",
    anzahlTeillisten: Number(attr(liste.kopf, "anzahlTeillisten") ?? 0),
    personen: elemente(liste.inhalt, "Arbeitnehmer").map(({ kopf, inhalt }) => ({
      idnr: pflicht(kopf, "idnr", /^\d{11}$/),
      refDatum: tagOder(kopf, "refDatumAG"),
      merkmale: elemente(inhalt, "BasisELStAM").map(merkmale),
      beitraege: elemente(inhalt, "KVPV").flatMap(beitraege),
      hinweise: hinweise(inhalt, "AN-Verfahrenshinweis"),
    })),
    hinweise: [...hinweise(liste.inhalt, "AG-Verfahrenshinweis"), ...steuernummerhinweise(liste.inhalt)],
  };
}
