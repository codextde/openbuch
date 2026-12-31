import { monatsname } from "../lohnabrechnung/index.ts";
import type { Cents } from "../money.ts";
import { feld, pflicht } from "../sv-meldeportal/abschnitte.ts";
import { type Abschnitt, betragText, datumText, type Feld, type SvPerson } from "../sv-meldeportal/typen.ts";

/*
 * Verdienst- und Arbeitsbescheinigungen: was Krankenkasse und Agentur für Arbeit wissen wollen, mit den Monaten aus den
 * Abrechnungen. Beide verlangen sie elektronisch (§ 107 SGB IV, § 313a SGB III); OpenBuch übermittelt nichts, die Werte trägt
 * man im SV-Meldeportal ein.
 */

/** Ein abgerechneter Monat */
export interface VerdienstMonat {
  jahr: number;
  monat: number;
  /** Laufendes Brutto und einmalig Gezahltes */
  laufend: Cents;
  einmalig: Cents;
  /** Gezahltes beitragspflichtiges Entgelt ohne Einmaliges, höchstens bis zur Grenze der Rentenversicherung */
  beitragspflichtig: Cents;
  netto: Cents;
  /** Bezahlte oder vereinbarte Stunden in Hundertsteln; null ohne Arbeitszeit */
  stunden: number | null;
  svTage: number;
  steuerklasse: number;
  /** Mit Kurzarbeit abgerechnet: der Lohn ohne den Ausfall und das Entgelt, aus dem nur der Betrieb Beiträge zahlt (§ 163 Abs. 6 SGB VI) */
  kurzarbeit?: { ohneAusfall: Cents; fiktiv: Cents };
}

export interface BescheinigungBetrieb {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  betriebsnummer: string;
  ansprechpartner: string;
  telefon: string;
}

export const monatKey = (m: Pick<VerdienstMonat, "jahr" | "monat">): string => `${m.jahr}-${String(m.monat).padStart(2, "0")}`;

export const betriebAbschnitt = (b: BescheinigungBetrieb): Abschnitt => ({
  titel: "Arbeitgeber",
  felder: [
    pflicht("Betriebsnummer", b.betriebsnummer, "fehlt unter Einstellungen › Lohn"),
    pflicht("Name", b.name, "fehlt in den Firmendaten"),
    pflicht("Anschrift", b.strasse && `${b.strasse}, ${b.plz} ${b.ort}`, "fehlt in den Firmendaten"),
    pflicht("Ansprechpartner", b.ansprechpartner, "fehlt unter Einstellungen › Lohn"),
    pflicht("Telefon", b.telefon, "fehlt unter Einstellungen › Lohn"),
  ],
});

export function versicherterAbschnitt(p: SvPerson, kasse = true): Abschnitt {
  return {
    titel: "Beschäftigte Person",
    felder: [
      pflicht("Versicherungsnummer", p.svNummer),
      feld("Name", `${p.nachname}, ${p.vorname}`),
      pflicht("Geburtsdatum", p.geburtsdatum ? datumText(p.geburtsdatum) : ""),
      feld("Anschrift", `${p.strasse}, ${p.plz} ${p.ort}`),
      ...(kasse
        ? p.lohn.art === "minijob"
          ? [
              pflicht(
                "Krankenkasse",
                p.angaben?.eigeneKasse ?? "",
                "fehlt in den Stammdaten. Frag die Person nach ihrer Krankenkasse; die Minijob-Zentrale beantwortet das nicht",
              ),
              ...(p.angaben?.eigeneKasse ? [pflicht("Betriebsnummer der Krankenkasse", p.angaben.eigeneKasseBetriebsnummer ?? "")] : []),
            ]
          : [feld("Krankenkasse", p.krankenkasse), pflicht("Betriebsnummer der Krankenkasse", p.krankenkasseBetriebsnummer)]
        : []),
    ],
  };
}

export type VerdienstAnlass = "krank" | "kind_krank" | "mutterschutz";

export const VERDIENST_ANLASS: Record<VerdienstAnlass, { titel: string; formular: string; monate: number }> = {
  krank: { titel: "Verdienstbescheinigung für Krankengeld", formular: "Entgeltersatzleistungen (EEL), Krankengeld", monate: 3 },
  kind_krank: { titel: "Verdienstbescheinigung für Kinderkrankengeld", formular: "Entgeltersatzleistungen (EEL), Kinderkrankengeld", monate: 1 },
  mutterschutz: { titel: "Verdienstbescheinigung für Mutterschaftsgeld", formular: "Entgeltersatzleistungen (EEL), Mutterschaftsgeld", monate: 3 },
};

export interface VerdienstEingabe {
  anlass: VerdienstAnlass;
  person: SvPerson;
  von: string;
  bis: string | null;
  /** Letzter Tag mit Lohnfortzahlung; null, wenn es keine gibt */
  lohnBis: string | null;
  /** Stunden in der Woche in Hundertsteln */
  wochenstunden: number;
  stundenlohn: Cents | null;
  /** Abgerechnete Monate vor der Abwesenheit, der jüngste zuerst; beim kranken Kind der Monat selbst zuerst */
  monate: readonly VerdienstMonat[];
}

const stundenText = (n: number) => betragText(n);

const KURZARBEIT: Record<VerdienstAnlass, string> = {
  // § 47b Abs. 3 SGB V
  krank: "Gekürzt durch Kurzarbeit. Fürs Krankengeld zählt der Lohn des letzten Monats vor der Kurzarbeit; gib der Krankenkasse beides an",
  kind_krank: "Gekürzt durch Kurzarbeit",
  mutterschutz: "Gekürzt durch Kurzarbeit. Fürs Mutterschaftsgeld zählt der Lohn ohne die Kürzung (§ 21 Abs. 2 Nr. 2 MuSchG)",
};

const monatsFelder = (m: VerdienstMonat, anlass: VerdienstAnlass, einmalHinweis: string): Feld[] => [
  feld("Brutto, laufend", betragText(m.laufend), m.kurzarbeit ? { hinweis: KURZARBEIT[anlass] } : {}),
  feld("Beitragspflichtiges Brutto, laufend", betragText(m.beitragspflichtig)),
  ...(m.kurzarbeit
    ? [
        feld("Brutto ohne den Ausfall", betragText(m.kurzarbeit.ohneAusfall), { hinweis: "Soll-Entgelt des Kurzarbeitergeldes, nicht gezahlt" }),
        feld("Fiktives Entgelt für die Beiträge", betragText(m.kurzarbeit.fiktiv), {
          hinweis: "80 % des Ausfalls, nicht gezahlt und nicht im Brutto. Nur eintragen, wo danach gefragt ist",
        }),
      ]
    : []),
  feld("Netto", betragText(m.netto), m.einmalig > 0 ? { hinweis: einmalHinweis } : {}),
  ...(m.einmalig > 0 ? [feld("Einmalzahlung", betragText(m.einmalig))] : []),
  ...(m.stunden === null ? [] : [feld("Stunden", stundenText(m.stunden))]),
  feld("Tage mit Lohn (Monat zu 30)", String(m.svTage)),
];

/** Einmalzahlungen der letzten zwölf Monate erhöhen das Krankengeld (§ 47 Abs. 2 Satz 6 SGB V) */
const ZWOELF = 12;

export function verdienstbescheinigung(e: VerdienstEingabe): Abschnitt[] {
  const { monate: anzahl } = VERDIENST_ANLASS[e.anlass];
  const einmalig = e.monate.slice(0, ZWOELF).reduce((s, m) => s + m.einmalig, 0);
  const zeitraum: Feld[] = {
    krank: [
      feld("Arbeitsunfähig seit", datumText(e.von)),
      feld(
        "Lohn fortgezahlt bis",
        e.lohnBis ? datumText(e.lohnBis) : "",
        e.lohnBis ? {} : { hinweis: "Keine Lohnfortzahlung, etwa in den ersten vier Wochen" },
      ),
      feld("Letzter Arbeitstag", "", { hinweis: "Tag vor der Krankheit, an dem die Person zuletzt gearbeitet hat" }),
    ],
    kind_krank: [
      feld("Ohne Lohn vom", datumText(e.von)),
      feld("bis", e.bis ? datumText(e.bis) : ""),
      feld("Ausgefallenes Brutto und Netto", "", { hinweis: "Unterschied zwischen dem vollen Monat und der Abrechnung mit den Fehltagen" }),
    ],
    mutterschutz: [
      feld("Beginn der Schutzfrist", datumText(e.von)),
      feld("Voraussichtlicher Tag der Entbindung", "", { hinweis: "Steht in der Bescheinigung der Praxis oder Hebamme" }),
    ],
  }[e.anlass];
  const einmalHinweis = "Enthält die Einmalzahlung. Gefragt ist das Netto ohne sie: Rechne den Monat dafür ohne die Einmalzahlung";
  return [
    {
      titel: "Zeitraum und Beschäftigung",
      felder: [
        ...zeitraum,
        feld("Beschäftigt seit", datumText(e.person.lohn.eintritt)),
        ...(e.person.lohn.austritt ? [feld("Beschäftigt bis", datumText(e.person.lohn.austritt))] : []),
        pflicht("Stunden in der Woche", e.wochenstunden > 0 ? stundenText(e.wochenstunden) : ""),
        feld("Entlohnung", e.stundenlohn === null ? "Monatslohn" : `Stundenlohn ${betragText(e.stundenlohn)}`),
        feld("Einmalzahlungen der letzten zwölf Monate", betragText(einmalig)),
      ],
    },
    ...e.monate.slice(0, anzahl).map((m) => ({ titel: monatsname(m.jahr, m.monat), felder: monatsFelder(m, e.anlass, einmalHinweis) })),
  ];
}

export interface ArbeitsbescheinigungEingabe {
  person: SvPerson;
  betrieb: BescheinigungBetrieb;
  ende: string;
  wochenstunden: number;
  /** Zeiten ohne Lohn, die länger als einen Monat dauern können: Krankengeld, Elternzeit, unbezahlt frei */
  ohneLohn: readonly { grund: string; von: string; bis: string | null }[];
  /** Bezahlte Abgeltung von Resturlaub */
  urlaubsabgeltung: Cents;
}

const STEUERKLASSEN = ["", "I", "II", "III", "IV", "V", "VI"];

/** Arbeitsbescheinigung nach § 312 SGB III; die Monate stehen daneben als Tabelle */
export function arbeitsbescheinigung(e: ArbeitsbescheinigungEingabe): Abschnitt[] {
  const { person } = e;
  const kuendigung = { hinweis: "Steht in der Kündigung oder im Aufhebungsvertrag" };
  return [
    betriebAbschnitt(e.betrieb),
    versicherterAbschnitt(person, false),
    {
      titel: "Beschäftigung",
      felder: [
        feld("Beginn", datumText(person.lohn.eintritt)),
        feld("Ende", datumText(e.ende)),
        pflicht("Tätigkeitsschlüssel", person.taetigkeitsschluessel),
        pflicht("Beitragsgruppen", person.beitragsgruppen, "wählt das Portal nach der Personengruppe"),
        feld("Personengruppe", person.personengruppe),
        pflicht("Stunden in der Woche", e.wochenstunden > 0 ? stundenText(e.wochenstunden) : ""),
        feld("Steuerklasse", STEUERKLASSEN[person.lohn.steuerklasse] ?? "", { hinweis: "Stand beim Ende; Wechsel im letzten Jahr zeigt die Tabelle" }),
        feld("Kinderfreibetrag", person.lohn.kinderfreibetraege > 0 ? "ja" : "nein"),
      ],
    },
    ...(e.ohneLohn.length > 0
      ? [{ titel: "Zeiten ohne Lohn", felder: e.ohneLohn.map((z) => feld(z.grund, `${datumText(z.von)} bis ${z.bis ? datumText(z.bis) : "zum Ende"}`)) }]
      : []),
    {
      titel: "Ende der Beschäftigung",
      felder: [
        feld("Beendet durch", "", { hinweis: "Arbeitgeber, Beschäftigte, Aufhebungsvertrag oder Ablauf der Befristung" }),
        feld("Gekündigt am", "", kuendigung),
        feld("Grund", "", { hinweis: "Bei vertragswidrigem Verhalten auch, ob und wann abgemahnt wurde" }),
        feld("Kündigungsfrist des Arbeitgebers", "", { hinweis: "Laut Vertrag, Tarif oder § 622 BGB" }),
        feld("Urlaubsabgeltung", betragText(e.urlaubsabgeltung)),
        feld("Abfindung", "", { hinweis: "Brutto, auch wenn sie erst später gezahlt wird" }),
      ],
    },
  ];
}

/** Zwölf Monate; sind darin weniger als 150 Tage mit Lohn, zählt die Agentur zwei Jahre (§ 150 Abs. 3 Nr. 1 SGB III) */
export function monateFuerArbeitsbescheinigung(monate: readonly VerdienstMonat[]): readonly VerdienstMonat[] {
  const jahr = monate.slice(0, ZWOELF);
  return jahr.reduce((s, m) => s + m.svTage, 0) < 150 ? monate.slice(0, 2 * ZWOELF) : jahr;
}
