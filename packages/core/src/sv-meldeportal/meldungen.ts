import { addDays } from "../holidays.ts";
import type { Cents } from "../money.ts";
import { monthOfDate, monthsBetween } from "../period.ts";
import { einzugsstelle, gerechneteBeitragsgruppen, gerechnetePersonengruppe, schluesselHinweise } from "./beitragsnachweis.ts";
import { abmeldungFrist, anmeldungFrist, jahresmeldungFrist } from "./termine.ts";
import { type Abschnitt, datumText, type Feld, type SvAbrechnung, type SvPerson } from "./typen.ts";

/*
 * DEÜV-Meldungen je Person zum Abtippen im SV-Meldeportal, Bereich „SV-Meldungen (Allgemein, Knappschaft, See)“
 * (Benutzerhandbuch SV-Meldeportal, Stand 01.12.2025, Kap. 4.1): Anmeldung mit Meldegrund 10, Abmeldung 30,
 * Jahresmeldung 50 und Sofortmeldung 20; wechselt Einzugsstelle, Beitrags- oder Personengruppe, Ab- und Anmeldung mit 31 und
 * 11, 32 und 12 oder 33 und 13 (§ 12 Abs. 1 DEÜV, https://www.gesetze-im-internet.de/de_v/__12.html). Inhalt nach § 28a Abs. 3 und 4 SGB IV
 * (https://www.gesetze-im-internet.de/sgb_4/__28a.html) und § 5 DEÜV (https://www.gesetze-im-internet.de/de_v/__5.html).
 * Was Haben nicht kennt (Statuskennzeichen) oder was in den Stammdaten fehlt (etwa die Staatsangehörigkeit), steht als
 * leeres Feld mit Hinweis da; Haben rät nichts. Den Gesellschafter-Geschäftsführer ohne SV-Pflicht meldet Haben nicht: Er ist nicht beschäftigt im
 * Sinne von § 7 Abs. 1 SGB IV.
 */

export type MeldungArt = "anmeldung" | "sofortmeldung" | "abmeldung" | "jahresmeldung";

type Grund = "10" | "11" | "12" | "13" | "20" | "30" | "31" | "32" | "33" | "50";

/** Meldegründe nach Anlage 1 des gemeinsamen Rundschreibens „Gemeinsames Meldeverfahren“ */
const FORMULAR: Record<Grund, string> = {
  "10": "SV-Meldungen › Anmeldung › 10 Beginn der Beschäftigung",
  "11": "SV-Meldungen › Anmeldung › 11 Krankenkassenwechsel",
  "12": "SV-Meldungen › Anmeldung › 12 Beitragsgruppenwechsel",
  "13": "SV-Meldungen › Anmeldung › 13 sonstige Gründe",
  "20": "SV-Meldungen › Sofortmeldung › 20 Sofortmeldung",
  "30": "SV-Meldungen › Abmeldung › 30 Ende der Beschäftigung",
  "31": "SV-Meldungen › Abmeldung › 31 Krankenkassenwechsel",
  "32": "SV-Meldungen › Abmeldung › 32 Beitragsgruppenwechsel",
  "33": "SV-Meldungen › Abmeldung › 33 sonstige Gründe",
  "50": "SV-Meldungen › Jahresmeldung › 50 Jahresmeldung",
};

const WECHSEL = { "1": "andere Einzugsstelle", "2": "andere Beitragsgruppe", "3": "andere Personengruppe" } as const;
type Wechsel = keyof typeof WECHSEL;

export interface DeuevMeldung {
  /** Schlüssel des Vermerks „im Portal abgegeben“ */
  gegenstand: string;
  art: MeldungArt;
  grund: string;
  titel: string;
  formular: string;
  /** Tag des Anlasses (Beginn, Ende, 31.12.), JJJJ-MM-TT */
  anlass: string;
  /** Letzter Tag der Meldung; null bei der Sofortmeldung, deren Pflicht Haben nicht kennt */
  frist: string | null;
  abschnitte: Abschnitt[];
  hinweise: string[];
  /** Alle Pflichtangaben aus Haben vorhanden */
  vollstaendig: boolean;
}

export interface MeldungenEingabe {
  employeeId: string;
  /** Aktuelle Stammdaten */
  person: SvPerson;
  /** Stammdaten eines Monats: Meldungen gelten nach den Verhältnissen ihres Zeitpunkts (§ 5 Abs. 1 DEÜV) */
  personImMonat?: (jahr: number, monat: number) => SvPerson;
  /** Festgeschriebene, nicht stornierte Abrechnungen dieser Person */
  abrechnungen: SvAbrechnung[];
  /** Zahltage aller Lohnläufe: die Abrechnung, mit der eine Meldung spätestens fällig ist */
  zahltage: string[];
  steuernummer: string;
  /** Monate, in denen die Beschäftigung ohne Lohn ruht: Für sie fehlt keine Abrechnung */
  ruht?: (jahr: number, monat: number) => boolean;
  /** Gehört die Firma zu einem Wirtschaftsbereich mit Sofortmeldung? Ohne Angabe steht sie zur Auswahl da */
  sofortmeldung?: boolean | null;
}

export const meldungGegenstand = (art: MeldungArt, employeeId: string, anlass: string): string => `${art}:${employeeId}:${anlass}`;

const feld = (name: string, wert: string, extra: Omit<Feld, "name" | "wert"> = {}): Feld => ({ name, wert, ...extra });
const pflicht = (name: string, wert: string, hinweis = "fehlt in den Stammdaten"): Feld => (wert ? feld(name, wert) : feld(name, "", { fehlt: true, hinweis }));

/** Volle Euro: Cent über 49 aufrunden, unter 50 abrunden (§ 5 Abs. 4 DEÜV) */
export const vollerEuro = (cents: Cents): string => String(Math.floor((cents + 50) / 100));

function personAbschnitt(p: SvPerson, nummerErsetzt = false): Abschnitt {
  return {
    titel: "Versicherte Person",
    felder: [
      nummerErsetzt
        ? feld("Versicherungsnummer", "", { hinweis: "leer lassen, die Rentenversicherung vergibt sie" })
        : pflicht("Versicherungsnummer", p.svNummer),
      pflicht("Familienname", p.nachname),
      pflicht("Vorname", p.vorname),
      pflicht("Geburtsdatum", p.geburtsdatum ? datumText(p.geburtsdatum) : ""),
      pflicht("Straße und Hausnummer", p.strasse),
      pflicht("Postleitzahl", p.plz),
      pflicht("Wohnort", p.ort),
    ],
  };
}

function empfaengerAbschnitt(p: SvPerson): Abschnitt {
  const stelle = einzugsstelle(p);
  return {
    titel: "Empfänger",
    felder: [pflicht("Betriebsnummer der Einzugsstelle", stelle?.betriebsnummer ?? ""), feld("Einzugsstelle", stelle?.name ?? "")],
  };
}

/** Geschlecht, wie es im Portal zur Auswahl steht */
const GESCHLECHT: Record<string, string> = { w: "weiblich", m: "männlich", d: "divers", x: "unbestimmt" };

/** Ohne Versicherungsnummer vergibt sie die Rentenversicherung aus diesen Angaben (§ 5 Abs. 7 DEÜV) */
function ohneNummerAbschnitt(p: SvPerson): Abschnitt[] {
  if (p.svNummer) return [];
  const a = p.angaben;
  return [
    {
      titel: "Statt der Versicherungsnummer",
      felder: [
        pflicht("Geschlecht", GESCHLECHT[a?.geschlecht ?? ""] ?? ""),
        feld("Geburtsname", a?.geburtsname ?? "", { hinweis: "nur, wenn er vom Familiennamen abweicht" }),
        pflicht("Geburtsort", a?.geburtsort ?? ""),
        pflicht("Geburtsland", a?.geburtsland ?? ""),
        pflicht("Staatsangehörigkeit", a?.staatsangehoerigkeit ?? ""),
      ],
    },
  ];
}

/**
 * Person mit den Merkmalen am Tag des Anlasses. Zeigt eine Abrechnung dieses Monats eine andere Beschäftigungsart als die
 * Stammdaten, gilt die Abrechnung: Für einen damals schon anders abgerechneten Monat entsteht keine Meldung an die neue Stelle.
 */
function personAm(e: MeldungenEingabe, tag: string): SvPerson {
  const { year, month } = monthOfDate(tag);
  const stand = e.personImMonat?.(year, month) ?? e.person;
  const abgerechnet = e.abrechnungen.find((a) => a.jahr === year && a.monat === month)?.person;
  const p = abgerechnet && abgerechnet.lohn.art !== stand.lohn.art ? abgerechnet : stand;
  const { eintritt, austritt } = e.person.lohn;
  return {
    ...e.person,
    krankenkasse: p.krankenkasse,
    krankenkasseBetriebsnummer: p.krankenkasseBetriebsnummer,
    personengruppe: p.personengruppe,
    beitragsgruppen: p.beitragsgruppen,
    taetigkeitsschluessel: p.taetigkeitsschluessel,
    lohn: { ...p.lohn, eintritt, austritt },
  };
}

/** Schlüssel, mit denen gerechnet wird, auch wo eine ältere Abrechnung sie leer festhält */
const beitragsgruppe = (p: SvPerson) => p.beitragsgruppen || gerechneteBeitragsgruppen(p);
const personengruppe = (p: SvPerson) => p.personengruppe || gerechnetePersonengruppe(p);

/** Merkmale, deren Wechsel den Meldezeitraum teilt (§ 12 Abs. 1 DEÜV) */
const merkmale = (p: SvPerson) => [p.lohn.art, einzugsstelle(p)?.betriebsnummer, personengruppe(p), beitragsgruppe(p)].join("|");

/** Letzte Ziffer des Meldegrunds: zuerst die Einzugsstelle, dann die Beitragsgruppe, sonst die Personengruppe */
function wechsel(alt: SvPerson, neu: SvPerson): Wechsel {
  if (einzugsstelle(alt)?.betriebsnummer !== einzugsstelle(neu)?.betriebsnummer) return "1";
  return beitragsgruppe(alt) !== beitragsgruppe(neu) ? "2" : "3";
}

/** Zeit mit denselben Merkmalen; `beginn` und `ende` sind null am Anfang und am Ende der versicherungspflichtigen Beschäftigung */
interface Zeitraum {
  von: string;
  bis: string | null;
  beginn: Wechsel | null;
  ende: Wechsel | null;
}

/** Beschäftigung bis zum Tag `horizont`, geteilt nach § 12 Abs. 1 DEÜV; ohne Zeiten als Gesellschafter-Geschäftsführer */
function zeitraeume(e: MeldungenEingabe, horizont: string): Zeitraum[] {
  const { eintritt, austritt } = e.person.lohn;
  const abschnitte = [{ von: eintritt, person: personAm(e, eintritt) }];
  for (const [jahr, monat] of monate(eintritt, austritt ?? horizont).slice(1)) {
    const von = `${jahr}-${String(monat).padStart(2, "0")}-01`;
    const person = personAm(e, von);
    if (merkmale(person) !== merkmale(abschnitte.at(-1)!.person)) abschnitte.push({ von, person });
  }
  const versichert = (i: number) => abschnitte[i] !== undefined && abschnitte[i].person.lohn.art !== "ggf";
  const zwischen = (i: number) => (versichert(i) && versichert(i + 1) ? wechsel(abschnitte[i]!.person, abschnitte[i + 1]!.person) : null);
  return abschnitte
    .map((a, i) => ({ von: a.von, bis: abschnitte[i + 1] ? addDays(abschnitte[i + 1]!.von, -1) : austritt, beginn: zwischen(i - 1), ende: zwischen(i) }))
    .filter((_, i) => versichert(i));
}

/** Monate von `von` bis `bis` (JJJJ-MM-TT), je als [jahr, monat] */
function monate(von: string, bis: string): [number, number][] {
  return monthsBetween(monthOfDate(von), monthOfDate(bis)).map(({ year, month }): [number, number] => [year, month]);
}

/**
 * Entgelt des Meldezeitraums: das in der Rentenversicherung beitragspflichtige Arbeitsentgelt (§ 28a Abs. 3 Satz 2
 * Nr. 2 b SGB IV), im Übergangsbereich die reduzierte beitragspflichtige Einnahme mit Kennzeichen und zusätzlich das
 * Entgelt ohne Übergangsbereich als Entgelt für die Rentenberechnung (Nr. 2 c; § 5 Abs. 10 DEÜV; DRV, summa summarum,
 * Lexikon „Übergangsbereich“). Kennzeichen 1: in allen Monaten im Übergangsbereich, 2: nur in einzelnen.
 */
function entgeltAbschnitt(e: MeldungenEingabe, p: SvPerson, von: string, bis: string): { von: string | null; abschnitt: Abschnitt; hinweise: string[] } {
  const zeitraum = monate(von, bis);
  const imZeitraum = zeitraum.map(([j, m]) => e.abrechnungen.find((a) => a.jahr === j && a.monat === m));
  const fehlend = zeitraum.filter(([j, m], i) => !imZeitraum[i] && !e.ruht?.(j, m)).map(([j, m]) => `${String(m).padStart(2, "0")}/${j}`);
  const vorhanden = imZeitraum.filter((a): a is SvAbrechnung => a !== undefined);
  const anders = vorhanden.filter((a) => merkmale(a.person) !== merkmale(p)).map((a) => `${String(a.monat).padStart(2, "0")}/${a.jahr}`);
  const widerspruch = anders.length > 0;
  const hinweise: string[] = [];
  if (fehlend.length > 0)
    hinweise.push(
      `Ohne festgeschriebene Abrechnung: ${fehlend.join(", ")}.${widerspruch ? "" : " Das Entgelt steht erst da, wenn alle Monate abgerechnet sind."}`,
    );
  if (widerspruch)
    hinweise.push(
      `In ${anders.join(", ")} ist mit anderer Beschäftigungsart, Krankenkasse oder Beitragsgruppe abgerechnet, als in den Lohndaten steht. Berichtige die Lohndaten oder storniere die Abrechnung; bis dahin bleiben Beginn und Entgelt offen.`,
    );
  // Minijob mit Mindestbemessung (§ 163 Abs. 8 SGB VI): ob 175 € oder das tatsächliche Entgelt zu melden ist, entscheidet Haben nicht
  const mindestbemessung = vorhanden.filter((a) => a.person.lohn.art === "minijob" && a.sv.bemessung.rvAv > a.svBrutto);
  if (mindestbemessung.length > 0) {
    hinweise.push(
      "Im Minijob lag das Entgelt unter der Mindestbeitragsbemessungsgrundlage der Rentenversicherung (§ 163 Abs. 8 SGB VI). Welches Entgelt dann zu melden ist, entscheidet Haben nicht; bei der Minijob-Zentrale klären.",
    );
  }
  const offen = widerspruch || fehlend.length > 0 || mindestbemessung.length > 0;
  const uebergang = vorhanden.filter((a) => a.sv.bemessung.arbeitnehmer !== null).length;
  const kennzeichen = uebergang === 0 ? "0" : uebergang === zeitraum.length ? "1" : "2";
  const beitragspflichtig = vorhanden.reduce((s, a) => s + a.sv.bemessung.rvAv, 0);
  const rentenberechnung = vorhanden.reduce((s, a) => s + (a.sv.bemessung.arbeitnehmer !== null ? a.svBrutto : a.sv.bemessung.rvAv), 0);
  const betrag = (cents: Cents) =>
    offen ? feld("", "", { fehlt: true, hinweis: "siehe Hinweise" }) : feld("", vollerEuro(cents), { hinweis: "volle Euro (§ 5 Abs. 4 DEÜV)" });
  const felder: Feld[] = [
    { ...betrag(beitragspflichtig), name: "Beitragspflichtiges Bruttoarbeitsentgelt in Euro" },
    feld("Kennzeichen Übergangsbereich", offen ? "" : kennzeichen, { hinweis: "0 kein, 1 in allen Monaten, 2 in einzelnen Monaten im Übergangsbereich" }),
    ...(kennzeichen !== "0" ? [{ ...betrag(rentenberechnung), name: "Entgelt Rentenberechnung in Euro" }] : []),
  ];
  return { von: widerspruch ? null : von, abschnitt: { titel: "Entgelt", felder }, hinweise };
}

/** Angaben zur Steuer im Minijob bei Entgeltmeldungen (§ 28a Abs. 3 Satz 2 Nr. 2 f SGB IV) */
function steuerAbschnitt(e: MeldungenEingabe, p: SvPerson): Abschnitt[] {
  if (p.lohn.art !== "minijob") return [];
  return [
    {
      titel: "Angaben zur Steuer",
      felder: [
        pflicht("Steuernummer des Arbeitgebers", e.steuernummer, "fehlt in den Firmendaten"),
        pflicht("Steuer-ID des Beschäftigten", e.person.steuerId),
        feld("Art der Besteuerung", "Pauschsteuer 2 %", { hinweis: "einheitliche Pauschsteuer nach § 40a Abs. 2 EStG" }),
      ],
    },
  ];
}

function meldesachverhalt(grund: Grund, p: SvPerson, von: string | null, bis: string | null): Abschnitt {
  const felder: Feld[] = [
    feld("Meldegrund", grund),
    pflicht("Beschäftigungszeit von", von ? datumText(von) : "", "siehe Hinweise"),
    ...(bis ? [feld("Beschäftigungszeit bis", datumText(bis))] : []),
    pflicht("Personengruppe", p.personengruppe),
    pflicht("Beitragsgruppe", p.beitragsgruppen),
    pflicht("Tätigkeitsschlüssel", p.taetigkeitsschluessel),
    feld("Mehrfachbeschäftigung", "nein", { hinweis: "Haben rechnet keine Mehrfachbeschäftigung" }),
  ];
  if (grund.startsWith("1")) {
    felder.push(
      feld("Staatsangehörigkeit", p.angaben?.staatsangehoerigkeit ?? "", { hinweis: "Schlüssel im Portal wählen (§ 28a Abs. 3 Satz 2 Nr. 1 f SGB IV)" }),
    );
    if (p.lohn.art === "beschaeftigt") {
      felder.push(
        feld("Statuskennzeichen", "", {
          hinweis:
            "nur bei Ehegatte, Lebenspartner oder Abkömmling des Arbeitgebers (1) oder geschäftsführendem GmbH-Gesellschafter (2), § 28a Abs. 3 Satz 2 Nr. 1 d und e SGB IV; kennt Haben nicht",
        }),
      );
    }
    if (p.lohn.art === "minijob") {
      felder.push(
        feld("Befreiung von der Rentenversicherungspflicht", p.lohn.minijob.rvBefreit ? "ja" : "nein", {
          hinweis: "Antrag nach § 6 Abs. 1b SGB VI, gesondert zu kennzeichnen (§ 5 Abs. 12 DEÜV); den Tag des Eingangs kennt Haben nicht",
        }),
      );
    }
  }
  return { titel: "Meldung", felder };
}

function fertig(m: Omit<DeuevMeldung, "vollstaendig" | "hinweise">, hinweise: string[]): DeuevMeldung {
  const vollstaendig = m.abschnitte.every((a) => a.felder.every((f) => !f.fehlt));
  return { ...m, hinweise, vollstaendig };
}

/** Das spätere von zwei Daten JJJJ-MM-TT */
const spaeter = (a: string, b: string): string => [a, b].sort()[1]!;

const nameVon = (p: SvPerson) => `${p.vorname} ${p.nachname}`;

const ohneVersicherungsnummer = (p: SvPerson) =>
  p.svNummer
    ? []
    : [
        "Ohne Versicherungsnummer braucht die Meldung Geburtsname, Geburtsort, Geburtsland, Geschlecht und Staatsangehörigkeit (§ 5 Abs. 7 DEÜV). Besser vorher die Versicherungsnummer im Portal abfragen (Kap. 4.3 des Benutzerhandbuchs).",
      ];

export function anmeldung(e: MeldungenEingabe, zeitraum?: Zeitraum): DeuevMeldung {
  const beginn = zeitraum?.von ?? e.person.lohn.eintritt;
  const anlass = zeitraum?.beginn ?? null;
  const grund: Grund = anlass ? `1${anlass}` : "10";
  const p = personAm(e, beginn);
  const stattNummer = ohneNummerAbschnitt(p);
  const nummerErsetzt = stattNummer.length > 0 && stattNummer.every((a) => a.felder.every((f) => !f.fehlt));
  return fertig(
    {
      gegenstand: meldungGegenstand("anmeldung", e.employeeId, beginn),
      art: "anmeldung",
      grund,
      titel: `Anmeldung ${nameVon(p)} (${anlass ? `ab ${datumText(beginn)}, ${WECHSEL[anlass]}` : `Beginn ${datumText(beginn)}`})`,
      formular: FORMULAR[grund],
      anlass: beginn,
      frist: anmeldungFrist(beginn, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p, nummerErsetzt), ...stattNummer, meldesachverhalt(grund, p, beginn, null)],
    },
    [...ohneVersicherungsnummer(p), ...schluesselHinweise(p)],
  );
}

/**
 * Sofortmeldung an die Datenstelle der Rentenversicherung, spätestens bei Aufnahme der Beschäftigung, nur in den
 * Wirtschaftsbereichen nach § 28a Abs. 4 SGB IV. Ist nicht angegeben, ob die Firma dazugehört, steht sie ohne Frist da.
 */
export function sofortmeldung(e: MeldungenEingabe): DeuevMeldung {
  const p = e.person;
  const beginn = p.lohn.eintritt;
  return fertig(
    {
      gegenstand: meldungGegenstand("sofortmeldung", e.employeeId, beginn),
      art: "sofortmeldung",
      grund: "20",
      titel: `Sofortmeldung ${nameVon(p)} (Beginn ${datumText(beginn)})`,
      formular: FORMULAR["20"],
      anlass: beginn,
      frist: e.sofortmeldung ? beginn : null,
      abschnitte: [personAbschnitt(p), { titel: "Meldung", felder: [feld("Meldegrund", "20"), feld("Tag der Beschäftigungsaufnahme", datumText(beginn))] }],
    },
    [
      ...(e.sofortmeldung ? ["Vor der ersten Arbeitsstunde abgeben (§ 28a Abs. 4 SGB IV). Sie ersetzt die Anmeldung nicht."] : []),
      ...(e.sofortmeldung
        ? []
        : [
            "Nur nötig im Bau-, Gaststätten-, Beherbergungs-, Personenbeförderungs-, Speditions-, Transport- und Logistik-, Schausteller-, Gebäudereinigungs-, Messebau-, Fleisch-, Prostitutions-, Wach- und Sicherheits-, Friseur- und Kosmetikgewerbe (§ 28a Abs. 4 SGB IV), dann spätestens bei Aufnahme der Beschäftigung. Sie ersetzt die Anmeldung nicht.",
          ]),
    ],
  );
}

export function abmeldung(e: MeldungenEingabe, zeitraum: Zeitraum | undefined = zeitraeume(e, e.person.lohn.eintritt).at(-1)): DeuevMeldung | null {
  const ende = zeitraum?.bis;
  if (!zeitraum || !ende) return null;
  const anlass = zeitraum.ende;
  const grund: Grund = anlass ? `3${anlass}` : "30";
  const p = personAm(e, ende);
  // Meldezeiträume enden mit dem Kalenderjahr (§ 5 Abs. 3 DEÜV); davor steht die Jahresmeldung
  const von = spaeter(zeitraum.von, `${ende.slice(0, 4)}-01-01`);
  const entgelt = entgeltAbschnitt(e, p, von, ende);
  return fertig(
    {
      gegenstand: meldungGegenstand("abmeldung", e.employeeId, ende),
      art: "abmeldung",
      grund,
      titel: `Abmeldung ${nameVon(p)} (${anlass ? `bis ${datumText(ende)}, ${WECHSEL[anlass]}` : `Ende ${datumText(ende)}`})`,
      formular: FORMULAR[grund],
      anlass: ende,
      // Beim Wechsel gilt für beide Meldungen die Frist der Anmeldung (§ 12 Abs. 4 DEÜV)
      frist: anlass ? anmeldungFrist(addDays(ende, 1), e.zahltage) : abmeldungFrist(ende, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt(grund, p, entgelt.von, ende), entgelt.abschnitt, ...steuerAbschnitt(e, p)],
    },
    [
      ...entgelt.hinweise,
      ...schluesselHinweise(p),
      ...(!anlass && addDays(p.lohn.eintritt, 42) >= ende
        ? ["Endet die Beschäftigung innerhalb der Frist der Anmeldung, gehen An- und Abmeldung zusammen als Meldegrund 40 (§ 8 Abs. 2 DEÜV)."]
        : []),
    ],
  );
}

export function jahresmeldung(e: MeldungenEingabe, jahr: number, zeitraum: Zeitraum | undefined = zeitraeume(e, `${jahr}-12-31`).at(-1)): DeuevMeldung {
  const bis = `${jahr}-12-31`;
  const p = personAm(e, bis);
  const von = spaeter(zeitraum?.von ?? p.lohn.eintritt, `${jahr}-01-01`);
  const entgelt = entgeltAbschnitt(e, p, von, bis);
  return fertig(
    {
      gegenstand: meldungGegenstand("jahresmeldung", e.employeeId, String(jahr)),
      art: "jahresmeldung",
      grund: "50",
      titel: `Jahresmeldung ${jahr} ${nameVon(p)}`,
      formular: FORMULAR["50"],
      anlass: bis,
      frist: jahresmeldungFrist(jahr, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt("50", p, entgelt.von, bis), entgelt.abschnitt, ...steuerAbschnitt(e, p)],
    },
    [...entgelt.hinweise, ...schluesselHinweise(p)],
  );
}

/** Jahre bis `bisJahr`, an deren 31. Dezember der Zeitraum läuft, ohne das, zu dessen Ende abgemeldet wird (§ 10 Abs. 1 Satz 2 DEÜV) */
function jahreMitJahresmeldung(z: Zeitraum, bisJahr: number): number[] {
  const erstes = Number(z.von.slice(0, 4));
  return Array.from({ length: Math.max(bisJahr - erstes + 1, 0) }, (_, i) => erstes + i).filter((jahr) => z.bis === null || z.bis > `${jahr}-12-31`);
}

/**
 * Alle Meldungen, die für die Person bis zum Jahr `bisJahr` anfallen: je Zeitraum mit denselben Merkmalen Anmeldung (die
 * erste mit Sofortmeldung), Jahresmeldungen und Abmeldung
 */
export function meldungen(e: MeldungenEingabe, bisJahr: number): DeuevMeldung[] {
  const { eintritt } = e.person.lohn;
  return zeitraeume(e, `${bisJahr}-12-31`).flatMap((z) => {
    const ab = abmeldung(e, z);
    return [
      anmeldung(e, z),
      ...(z.von === eintritt && e.sofortmeldung !== false ? [sofortmeldung(e)] : []),
      ...jahreMitJahresmeldung(z, bisJahr).map((jahr) => jahresmeldung(e, jahr, z)),
      ...(ab ? [ab] : []),
    ];
  });
}
