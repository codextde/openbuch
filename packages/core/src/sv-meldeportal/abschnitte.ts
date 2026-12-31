import { landName } from "../laender.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import type { Cents } from "../money.ts";
import { einzugsstelle, gerechnetePersonengruppe } from "./beitragsnachweis.ts";
import { type Abschnitt, datumText, type Feld, type SvAbrechnung, type SvAnlass, type SvPerson } from "./typen.ts";
import { merkmale, monate } from "./zeitraeume.ts";

/* Bausteine der Meldungen: Arten und Gründe, Felder und die Abschnitte, die mehrere Formulare des SV-Meldeportals haben */

export type MeldungArt =
  | "anmeldung"
  | "sofortmeldung"
  | "abmeldung"
  | "jahresmeldung"
  // Ab hier aus weitere.ts
  | "unterbrechung"
  | "sondermeldung"
  | "elternzeit"
  | "uv"
  | "lohnnachweis"
  | "versicherungsnummer"
  | "mitgliedschaft"
  | "kinder"
  | "a1"
  | "betriebsdaten";

export type Grund =
  | "10"
  | "11"
  | "12"
  | "13"
  | "20"
  | "30"
  | "31"
  | "32"
  | "33"
  | "34"
  | "36"
  | "40"
  | "50"
  | "51"
  | "52"
  | "53"
  | "54"
  | "70"
  | "71"
  | "72"
  | "92";

/** Meldegründe nach Anlage 1 des gemeinsamen Rundschreibens „Gemeinsames Meldeverfahren“ */
export const FORMULAR: Record<Grund, string> = {
  "10": "SV-Meldungen › Anmeldung › 10 Beginn der Beschäftigung",
  "11": "SV-Meldungen › Anmeldung › 11 Krankenkassenwechsel",
  "12": "SV-Meldungen › Anmeldung › 12 Beitragsgruppenwechsel",
  "13": "SV-Meldungen › Anmeldung › 13 sonstige Gründe",
  "20": "SV-Meldungen › Sofortmeldung › 20 Sofortmeldung",
  "30": "SV-Meldungen › Abmeldung › 30 Ende der Beschäftigung",
  "31": "SV-Meldungen › Abmeldung › 31 Krankenkassenwechsel",
  "32": "SV-Meldungen › Abmeldung › 32 Beitragsgruppenwechsel",
  "33": "SV-Meldungen › Abmeldung › 33 sonstige Gründe",
  "34": "SV-Meldungen › Abmeldung › 34 Ende nach einer Unterbrechung von länger als einem Monat",
  "36": "SV-Meldungen › Abmeldung › 36 Wechsel des Entgeltabrechnungssystems",
  "40": "SV-Meldungen › Abmeldung › 40 gleichzeitige An- und Abmeldung",
  "50": "SV-Meldungen › Jahresmeldung › 50 Jahresmeldung",
  "51": "SV-Meldungen › Unterbrechungsmeldung › 51 Bezug von Entgeltersatzleistungen",
  "52": "SV-Meldungen › Unterbrechungsmeldung › 52 Elternzeit",
  "53": "SV-Meldungen › Unterbrechungsmeldung › 53 gesetzliche Dienstpflicht oder freiwilliger Wehrdienst",
  "54": "SV-Meldungen › Sondermeldung › 54 einmalig gezahltes Arbeitsentgelt",
  "70": "SV-Meldungen › Jahresmeldung › 70 Jahresmeldung für freigestellte Arbeitnehmer",
  "71": "SV-Meldungen › Abmeldung › 71 Meldung des Vortages der Insolvenz / der Freistellung",
  "72": "SV-Meldungen › Abmeldung › 72 Entgeltmeldung zum rechtlichen Ende der Beschäftigung",
  "92": "SV-Meldungen › Jahresmeldung › 92 UV-Jahresmeldung",
};

/** Meldungen, deren Inhalt die Person in Textform bekommt; die zur Unfallversicherung nicht (§ 28a Abs. 5 SGB IV) */
export const BESCHEINIGTE_MELDUNGEN: readonly MeldungArt[] = [
  "anmeldung",
  "sofortmeldung",
  "abmeldung",
  "jahresmeldung",
  "unterbrechung",
  "sondermeldung",
  "elternzeit",
];

/** „50 Jahresmeldung“; ein unbekannter Grund bleibt, wie er ist */
export const meldegrundText = (grund: string): string => FORMULAR[grund as Grund]?.split(" › ").at(-1) ?? grund;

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

/** Monate des Jahres, die das bisherige Programm abgerechnet hat; ein Betrag ist null, solange er nicht eingetragen ist */
export interface SvVortrag {
  bisMonat: number;
  /** Beitragspflichtiges Entgelt zur Rentenversicherung */
  rvEntgelt: Cents | null;
  uvEntgelt: Cents | null;
  /** Arbeitsstunden in Hundertsteln */
  uvStunden: number | null;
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
  /** Elternzeit, Krankengeld, unbezahlte Freistellung und anderes, was Meldungen auslöst */
  anlaesse?: readonly SvAnlass[];
  /** Ob zu einem Gegenstand schon ein Vermerk „abgegeben“ da ist */
  gemeldet?: (gegenstand: string) => boolean;
  /** Gehört die Firma zu einem Wirtschaftsbereich mit Sofortmeldung? Ohne Angabe steht sie zur Auswahl da */
  sofortmeldung?: boolean | null;
  vortrag?: (jahr: number) => SvVortrag | null;
}

const STATUSKENNZEICHEN = { "": "", familie: "1", gesellschafter: "2" } as const;

export const meldungGegenstand = (art: MeldungArt, employeeId: string, anlass: string): string => `${art}:${employeeId}:${anlass}`;

export const feld = (name: string, wert: string, extra: Omit<Feld, "name" | "wert"> = {}): Feld => ({ name, wert, ...extra });
export const pflicht = (name: string, wert: string, hinweis = "fehlt in den Stammdaten"): Feld =>
  wert ? feld(name, wert) : feld(name, "", { fehlt: true, hinweis });

/** Volle Euro: Cent über 49 aufrunden, unter 50 abrunden (§ 5 Abs. 4 DEÜV) */
export const vollerEuro = (cents: Cents): string => String(Math.floor((cents + 50) / 100));

export function personAbschnitt(p: SvPerson, nummerErsetzt = false): Abschnitt {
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
      ...(p.lohn.ausland && p.lohn.ausland.staat !== "DE" ? [feld("Land", landName(p.lohn.ausland.staat))] : []),
    ],
  };
}

export function empfaengerAbschnitt(p: SvPerson): Abschnitt {
  const stelle = einzugsstelle(p);
  return {
    titel: "Empfänger",
    felder: [pflicht("Betriebsnummer der Einzugsstelle", stelle?.betriebsnummer ?? ""), feld("Einzugsstelle", stelle?.name ?? "")],
  };
}

/** Geschlecht, wie es im Portal zur Auswahl steht */
const GESCHLECHT: Record<string, string> = { w: "weiblich", m: "männlich", d: "divers", x: "unbestimmt" };

/** Ohne Versicherungsnummer vergibt sie die Rentenversicherung aus diesen Angaben (§ 5 Abs. 7 DEÜV) */
export function ohneNummerAbschnitt(p: SvPerson): Abschnitt[] {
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

/** Was nach der Märzklausel zum Vorjahr gehört und mit Grund 54 gemeldet wird */
const vorjahrTeil = (a: SvAbrechnung) => (a.sv.einmalig?.vorjahr ? a.sv.einmalig.rvAv : 0);

/** Vortrag des Jahres, wenn der Zeitraum mit der Beschäftigung im Jahr beginnt und alle vorgetragenen Monate enthält */
function vorgetragen(e: MeldungenEingabe, von: string, bis: string): SvVortrag | null {
  const jahr = Number(von.slice(0, 4));
  const vortrag = e.vortrag?.(jahr) ?? null;
  const beginn = [e.person.lohn.eintritt, `${jahr}-01-01`].sort()[1]!;
  return vortrag !== null && vortrag.rvEntgelt !== null && von === beginn && bis >= monatsgrenzen(jahr, vortrag.bisMonat).letzter ? vortrag : null;
}

/**
 * Entgelt des Meldezeitraums: das in der Rentenversicherung beitragspflichtige Arbeitsentgelt (§ 28a Abs. 3 Satz 2
 * Nr. 2 b SGB IV), im Übergangsbereich die reduzierte beitragspflichtige Einnahme mit Kennzeichen und zusätzlich das
 * Entgelt ohne Übergangsbereich als Entgelt für die Rentenberechnung (Nr. 2 c; § 5 Abs. 10 DEÜV; DRV, summa summarum,
 * Lexikon „Übergangsbereich“). Kennzeichen 1: in allen Monaten im Übergangsbereich, 2: nur in einzelnen.
 */
export function entgeltAbschnitt(e: MeldungenEingabe, p: SvPerson, von: string, bis: string): { von: string | null; abschnitt: Abschnitt; hinweise: string[] } {
  const zeitraum = monate(von, bis);
  const imZeitraum = zeitraum.map(([j, m]) => e.abrechnungen.find((a) => a.jahr === j && a.monat === m));
  const davor = vorgetragen(e, von, bis);
  const fehlend = zeitraum
    .filter(([j, m], i) => m > (davor?.bisMonat ?? 0) && !imZeitraum[i] && !e.ruht?.(j, m))
    .map(([j, m]) => `${String(m).padStart(2, "0")}/${j}`);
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
  if (davor)
    hinweise.push(
      `Mit dem Entgelt aus dem bisherigen Programm bis ${String(davor.bisMonat).padStart(2, "0")}/${von.slice(0, 4)}.${uebergang > 0 ? " Lag es dort im Übergangsbereich, prüfe Kennzeichen und Entgelt Rentenberechnung." : ""}`,
    );
  const beitragspflichtig = vorhanden.reduce((s, a) => s + a.sv.bemessung.rvAv - vorjahrTeil(a), davor?.rvEntgelt ?? 0);
  const rentenberechnung = vorhanden.reduce(
    (s, a) => s + (a.sv.bemessung.arbeitnehmer !== null ? a.svBrutto : a.sv.bemessung.rvAv - vorjahrTeil(a)),
    davor?.rvEntgelt ?? 0,
  );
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
export function steuerAbschnitt(e: MeldungenEingabe, p: SvPerson): Abschnitt[] {
  if (p.lohn.art !== "minijob") return [];
  return [
    {
      titel: "Angaben zur Steuer",
      felder: [
        pflicht("Steuernummer des Arbeitgebers", e.steuernummer, "fehlt in den Firmendaten"),
        pflicht("Steuer-ID des Beschäftigten", e.person.steuerId),
        p.lohn.minijob.pauschsteuer && !p.lohn.kurzfristig
          ? feld("Art der Besteuerung", "Pauschsteuer 2 %", { hinweis: "Kennzeichen 1: einheitliche Pauschsteuer nach § 40a Abs. 2 EStG" })
          : feld("Art der Besteuerung", "keine Pauschsteuer", { hinweis: "Kennzeichen 0: Die Lohnsteuer geht ans Finanzamt" }),
      ],
    },
  ];
}

export function meldesachverhalt(grund: Grund, p: SvPerson, von: string | null, bis: string | null): Abschnitt {
  const felder: Feld[] = [
    feld("Meldegrund", grund),
    pflicht("Beschäftigungszeit von", von ? datumText(von) : "", "siehe Hinweise"),
    ...(bis ? [feld("Beschäftigungszeit bis", datumText(bis))] : []),
    pflicht("Personengruppe", p.personengruppe),
    pflicht("Beitragsgruppe", p.beitragsgruppen),
    pflicht("Tätigkeitsschlüssel", p.taetigkeitsschluessel),
    p.lohn.mehrfach
      ? feld("Mehrfachbeschäftigung", "ja", { hinweis: `auch bei ${p.lohn.mehrfach.arbeitgeber.join(", ")}` })
      : feld("Mehrfachbeschäftigung", "nein", { hinweis: "In den Stammdaten steht keine weitere Beschäftigung" }),
  ];
  if (grund.startsWith("1") || grund === "40") {
    felder.push(
      feld("Staatsangehörigkeit", p.angaben?.staatsangehoerigkeit ?? "", { hinweis: "Schlüssel im Portal wählen (§ 28a Abs. 3 Satz 2 Nr. 1 f SGB IV)" }),
    );
    if (p.lohn.art === "beschaeftigt") {
      felder.push(
        feld("Statuskennzeichen", STATUSKENNZEICHEN[p.angaben?.verhaeltnis ?? ""], {
          hinweis: p.angaben?.verhaeltnis
            ? "Die Einzugsstelle beantragt darauf die Statusfeststellung bei der DRV Bund (§ 7a Abs. 1 Satz 2 SGB IV)"
            : "bleibt leer. Nur bei Ehegatte, Lebenspartner oder Abkömmling des Arbeitgebers (1) oder geschäftsführendem GmbH-Gesellschafter (2); trag das in den Stammdaten ein (§ 28a Abs. 3 Satz 2 Nr. 1 d und e SGB IV)",
        }),
      );
    }
    if (gerechnetePersonengruppe(p) === "110") {
      felder.push(
        feld("Art der Krankenversicherung", p.lohn.kv.art === "gesetzlich" ? "gesetzlich" : "privat oder anderweitig", {
          hinweis: `Kennzeichen ${p.lohn.kv.art === "gesetzlich" ? 1 : 2} (§ 28a Abs. 9a SGB IV); den Nachweis legst du zu den Lohnunterlagen`,
        }),
      );
    } else if (p.lohn.art === "minijob") {
      felder.push(
        feld("Befreiung von der Rentenversicherungspflicht", p.lohn.minijob.rvBefreit ? "ja" : "nein", {
          hinweis: `Antrag nach § 6 Abs. 1b SGB VI, gesondert zu kennzeichnen (§ 5 Abs. 12 DEÜV)${p.rvAntragAm ? `; eingegangen am ${datumText(p.rvAntragAm)}` : p.lohn.minijob.rvBefreit ? "; den Tag des Eingangs trägst du in den Stammdaten ein" : ""}`,
        }),
      );
    }
  }
  return { titel: "Meldung", felder };
}

export function fertig(m: Omit<DeuevMeldung, "vollstaendig" | "hinweise">, hinweise: string[]): DeuevMeldung {
  const vollstaendig = m.abschnitte.every((a) => a.felder.every((f) => !f.fehlt));
  return { ...m, hinweise, vollstaendig };
}

export const nameVon = (p: SvPerson) => `${p.vorname} ${p.nachname}`;
