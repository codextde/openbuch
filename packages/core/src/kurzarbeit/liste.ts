import type { Bericht, BerichtZeile } from "../bericht.ts";
import { formatHundredths, type Cents } from "../money.ts";
import { monatsname } from "../lohnabrechnung/kalender.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/index.ts";
import type { KurzarbeitErgebnis } from "./typen.ts";

/*
 * Listen zum Antrag auf Kurzarbeitergeld. Die Agentur für Arbeit nimmt eigene Vordrucke an, wenn alle Angaben daraus hervorgehen
 * (Hinweise Kug, Nr. 3.0.2): Spalten der Abrechnungsliste (Kug 108) und die Angaben für den Leistungsantrag (Kug 107). Eine Liste für
 * die Krankenkasse nennt das Krankengeld in Höhe des Kurzarbeitergeldes (§ 47b Abs. 4 SGB V), je Kasse eine eigene.
 */

/** Eine Person in der Liste; `k` null, wenn sie im früheren Antrag stand und jetzt keinen Anspruch mehr hat (Hinweise Kug, Nr. 3.0.1) */
export interface KugPerson {
  name: string;
  svNummer: string;
  steuerklasse: number;
  /** Faktor in Tausendsteln, 1000 ohne */
  faktor: number;
  /** Tag der Einstellung oder Kündigung im Monat und Ähnliches */
  vermerk: string;
  k: KurzarbeitErgebnis | null;
  korrektur: boolean;
}

export interface KugListe {
  jahr: number;
  monat: number;
  firma: string;
  betriebsnummer: string;
  kugNummer: string;
  ausfallNummer: string;
  /** Leer für den ganzen Betrieb */
  abteilung: string;
  /** Beschäftigte ohne Auszubildende */
  beschaeftigte: number;
  personen: readonly KugPerson[];
  korrektur: boolean;
}

const stunden = (n: number) => formatHundredths(n);
const summe = (liste: readonly KugPerson[], f: (k: KurzarbeitErgebnis) => Cents) => liste.reduce((s, p) => s + (p.k ? f(p.k) : 0), 0);
const kopf = (l: KugListe): [string, string][] => [
  ["Abrechnungsmonat", monatsname(l.jahr, l.monat)],
  ["Betriebsnummer", l.betriebsnummer || "fehlt"],
];
const person = (p: KugPerson) =>
  [
    p.name,
    p.svNummer || "Versicherungsnummer fehlt",
    ...(p.faktor === 1000 ? [] : [`Faktor ${(p.faktor / 1000).toFixed(3).replace(".", ",")}`]),
    ...(p.vermerk ? [p.vermerk] : []),
  ].join(", ");
const klasse = (p: KugPerson) =>
  p.k ? `${p.k.ohneSteuer ? "ohne Steuer" : ["I", "II", "III", "IV", "V", "VI"][p.steuerklasse - 1]} / ${p.k.leistungssatz}` : "";

/** Leistungsantrag und Abrechnungsliste eines Monats für die Agentur für Arbeit */
export function kugAntrag(l: KugListe): Bericht {
  const mitKug = l.personen.filter((p) => p.k && p.k.kug > 0);
  const ueber10 = mitKug.filter((p) => p.k && (p.k.soll - p.k.ist) * 10 > p.k.soll).length;
  const grenze = svBeschaeftigtJahr(l.jahr)?.werte.bbgRvAv ?? Number.POSITIVE_INFINITY;
  const zeile = (p: KugPerson, i: number): BerichtZeile => ({
    zellen: [
      `${i + 1}${p.korrektur ? " K" : ""}`,
      person(p),
      stunden(p.k?.ausfall ?? 0),
      stunden(p.k?.krank ?? 0),
      stunden((p.k?.ausfall ?? 0) + (p.k?.krank ?? 0)),
      // Spalte 4: höchstens die Bemessungsgrenze der Rentenversicherung (Hinweise Kug, Nr. 10.0.1)
      Math.min(p.k?.soll ?? 0, grenze),
      p.k?.ist ?? 0,
      klasse(p),
      p.k?.satzSoll ?? 0,
      p.k?.satzIst ?? 0,
      p.k?.jeStunde ?? 0,
      p.k?.kug ?? 0,
    ],
  });
  return {
    titel: `${l.korrektur ? "Korrektur der " : ""}Abrechnungsliste Kurzarbeitergeld ${monatsname(l.jahr, l.monat)}`,
    firma: l.firma,
    kopf: [
      ...kopf(l),
      ["Kug-Nummer", l.kugNummer || "fehlt"],
      ["Arbeitsausfall-Nummer", l.ausfallNummer || "fehlt"],
      ["Betrieb oder Abteilung", l.abteilung || "gesamter Betrieb"],
    ],
    tabellen: [
      {
        titel: "Angaben für den Leistungsantrag",
        spalten: [{ titel: "Angabe" }, { titel: "Wert", rechts: true, breite: "9em" }],
        zeilen: [
          { zellen: ["Beschäftigte ohne Auszubildende", String(l.beschaeftigte)] },
          { zellen: ["Personen mit Kurzarbeitergeld", String(mitKug.length)] },
          { zellen: ["davon mit mehr als 10 % Entgeltausfall", String(ueber10)] },
          { zellen: ["davon mit höchstens 10 % Entgeltausfall", String(mitKug.length - ueber10)] },
          { zellen: ["Ausfallstunden mit Kurzarbeitergeld", stunden(summe(mitKug, (k) => k.ausfall))] },
          { zellen: ["Arbeitsstunden dieser Personen ohne den Ausfall", stunden(summe(mitKug, (k) => k.sollStunden))] },
          { zellen: ["Kurzarbeitergeld", summe(mitKug, (k) => k.kug)], art: "summe" },
        ],
      },
      {
        titel: "Abrechnungsliste",
        spalten: [
          { titel: "Nr.", breite: "3em" },
          { titel: "Name, Versicherungsnummer" },
          // Spalte 3: Stunden je Leistung und zusammen (Hinweise Kug, Nr. 8.1)
          { titel: "Std. mit Kug", rechts: true, breite: "4em" },
          { titel: "Std. mit Krankengeld", rechts: true, breite: "5em" },
          { titel: "Ausfall Std. gesamt", rechts: true, breite: "5em" },
          { titel: "Soll-Entgelt", rechts: true, breite: "6em" },
          { titel: "Ist-Entgelt", rechts: true, breite: "6em" },
          { titel: "Klasse / Satz", breite: "6em" },
          { titel: "Leistungssatz Soll", rechts: true, breite: "6em" },
          { titel: "Leistungssatz Ist", rechts: true, breite: "6em" },
          { titel: "je Stunde", rechts: true, breite: "5em" },
          { titel: "Kurzarbeitergeld", rechts: true, breite: "7em" },
        ],
        zeilen: [
          ...l.personen.map(zeile),
          {
            art: "summe",
            zellen: [
              "",
              "Summe",
              stunden(summe(l.personen, (k) => k.ausfall)),
              stunden(summe(l.personen, (k) => k.krank)),
              stunden(summe(l.personen, (k) => k.ausfall + k.krank)),
              "",
              "",
              "",
              "",
              "",
              "",
              summe(l.personen, (k) => k.kug),
            ],
          },
        ],
        leer: "Niemand bekommt Kurzarbeitergeld.",
      },
    ],
    hinweise: [
      "Leistungssatz 1 sind 67 %, 2 sind 60 % der Differenz der pauschalierten Nettoentgelte.",
      ...(l.korrektur ? ["Mit K sind Personen gekennzeichnet, deren Werte sich seit dem ersten Antrag geändert haben oder die neu sind."] : []),
      "Dem Antrag liegt die Stellungnahme des Betriebsrats bei, wenn es einen gibt.",
    ],
    quer: true,
  };
}

/** Krankengeld in Höhe des Kurzarbeitergeldes zur Erstattung durch eine Krankenkasse */
export function krankengeldListe(l: KugListe, kasse: { name: string; iban: string; bank: string }): Bericht {
  return {
    titel: `Krankengeld in Höhe des Kurzarbeitergeldes ${monatsname(l.jahr, l.monat)}`,
    firma: l.firma,
    kopf: [...kopf(l), ["Krankenkasse", kasse.name], ["Erstattung auf", [kasse.iban, kasse.bank].filter(Boolean).join(", ") || "IBAN fehlt"]],
    tabellen: [
      {
        spalten: [
          { titel: "Name, Versicherungsnummer" },
          { titel: "Std. mit Kurzarbeitergeld", rechts: true, breite: "7em" },
          { titel: "Std. mit Krankengeld", rechts: true, breite: "7em" },
          { titel: "Ausfall Std.", rechts: true, breite: "5em" },
          { titel: "Soll-Entgelt", rechts: true, breite: "7em" },
          { titel: "Ist-Entgelt", rechts: true, breite: "7em" },
          { titel: "je Stunde", rechts: true, breite: "5em" },
          { titel: "Krankengeld", rechts: true, breite: "7em" },
        ],
        zeilen: [
          ...l.personen.flatMap((p): BerichtZeile[] =>
            p.k
              ? [
                  {
                    zellen: [
                      person(p),
                      stunden(p.k.ausfall),
                      stunden(p.k.krank),
                      stunden(p.k.ausfall + p.k.krank),
                      p.k.soll,
                      p.k.ist,
                      p.k.jeStunde,
                      p.k.krankengeld,
                    ],
                  },
                ]
              : [],
          ),
          { art: "summe", zellen: ["Summe", "", "", "", "", "", "", summe(l.personen, (k) => k.krankengeld)] },
        ],
      },
    ],
    hinweise: [
      "Gezahlt nach § 47b Abs. 4 SGB V für Personen, die schon vor Beginn der Kurzarbeit im Betrieb arbeitsunfähig waren und Entgeltfortzahlung bekommen. Die Beiträge aus diesem Krankengeld führt die Krankenkasse ab.",
    ],
    quer: true,
  };
}
