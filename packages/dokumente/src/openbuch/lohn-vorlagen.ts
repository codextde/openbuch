import { type Cents, formatDecimal, formatEuro, tageText } from "@haben/core";
import { formatDate } from "../format.ts";
import type { Blatt } from "./blatt.ts";
import { arbeitgebersignal, kurzarbeitVereinbarung } from "./lohn-schreiben.ts";

/*
 * Vorlagen zur Einstellung als PDF zum Ausdrucken oder Verschicken (docs/lohn-personalakte.md): Fragebogen, Erklärung zu
 * Kindern, Antrag auf Befreiung von der Rentenversicherung und ein Muster für den Arbeitsvertrag. Mit einer Person stehen ihre
 * Angaben schon darin.
 */

export interface VorlagePerson {
  vorname: string;
  nachname: string;
  strasse: string;
  plz: string;
  ort: string;
  geburtsdatum: string;
  geburtsname: string;
  geburtsort: string;
  staatsangehoerigkeit: string;
  steuerId: string;
  svNummer: string;
  krankenkasse: string;
  iban: string;
  eintritt: string;
  minijob: boolean;
  monatsgehalt: Cents;
  stundenlohn: Cents | null;
  /** Hundertstelstunden je Woche und Arbeitstage */
  wochenstunden: number;
  arbeitstage: number;
  /** Zehnteltage */
  urlaubstage: number | null;
}

type Feld = NonNullable<NonNullable<Blatt["abschnitte"]>[number]["felder"]>[number];
type Abschnitt = NonNullable<Blatt["abschnitte"]>[number];
/** Angaben aus Einstellungen › Lohn für das Merkblatt und das Finanzamt */
export interface VorlageBetrieb {
  /** Tag der Krankheit, an dem das Attest vorliegen muss */
  attestAbTag: number;
  ansprechpartner: string;
  telefon: string;
  /** Unter dieser Nummer meldet die Firma Lohnsteuer an, bei diesem Finanzamt */
  steuernummer: string;
  finanzamt: string;
}
export type Grundlage = { firma: Blatt["firma"]; betrieb: VorlageBetrieb; person: VorlagePerson | null; heute: string };

const feld = (name: string, wert?: string): Feld => ({ name, ...(wert ? { wert } : {}) });
const wahl = (name: string, ...auswahl: string[]): Feld => ({ name, auswahl });
const abschnitt = (titel: string, felder: Feld[], ...texte: string[]): Abschnitt => ({ titel, punkte: texte.map((text) => ({ text })), felder });
const UNTERSCHRIFT = ["Ort, Datum", "Unterschrift"];

const name = (p: VorlagePerson | null) => (p ? `${p.vorname} ${p.nachname}` : "");
const anschrift = (p: VorlagePerson | null) => (p ? [p.strasse, `${p.plz} ${p.ort}`.trim()].filter(Boolean).join(", ") : "");

const zurPerson = (p: VorlagePerson | null): Abschnitt =>
  abschnitt("Zur Person", [
    feld("Familienname, Vorname", p ? `${p.nachname}, ${p.vorname}` : ""),
    feld("Geburtsname", p?.geburtsname),
    feld("Geburtsdatum", p ? formatDate(p.geburtsdatum) : ""),
    feld("Geburtsort, Geburtsland", p?.geburtsort),
    wahl("Geschlecht", "weiblich", "männlich", "divers", "keine Angabe"),
    feld("Anschrift", anschrift(p)),
    feld("Staatsangehörigkeit", p?.staatsangehoerigkeit),
    feld("Telefon, E-Mail (freiwillig)"),
    feld("IBAN für den Lohn", p?.iban),
  ]);

const ERKLAERUNG = abschnitt(
  "Erklärung",
  [],
  "Die Angaben stimmen. Änderungen teile ich sofort mit, vor allem jede weitere Beschäftigung, auch als Minijob, und eine Änderung bei Krankenkasse oder Anschrift. Fordert die Rentenversicherung Beiträge nach, weil ich eine Beschäftigung nicht gemeldet habe, kann das auch für mich Folgen haben.",
);

const beschaeftigungen = (minijob: boolean) =>
  abschnitt("Weitere Beschäftigungen", [
    wahl("Weitere Beschäftigung", "nein", "ja, als Minijob", "ja, mit Sozialversicherung"),
    feld("Arbeitgeber, Ort"),
    feld("Beginn, Lohn im Monat"),
    ...(minijob ? [feld("Kurzfristige Beschäftigungen in diesem Jahr: Arbeitgeber, von, bis, Arbeitstage")] : []),
  ]);

function personalbogen({ firma, person: p, heute }: Grundlage, minijob: boolean): Blatt {
  return {
    titel: minijob ? "Personalfragebogen Minijob" : "Personalfragebogen",
    firma,
    stand: heute,
    einleitung: minijob
      ? "Auch für kurzfristige Beschäftigung. Bitte vollständig ausfüllen, die Angaben brauchen wir für Lohnabrechnung, Lohnsteuer und Sozialversicherung (§ 28o SGB IV)."
      : "Bitte vollständig ausfüllen. Die Angaben brauchen wir für Lohnabrechnung, Lohnsteuer und Sozialversicherung (§ 28o SGB IV).",
    angaben: [],
    abschnitte: [
      zurPerson(p),
      abschnitt("Steuer", [
        feld("Steuerliche Identifikationsnummer (11 Ziffern)", p?.steuerId),
        wahl("Diese Beschäftigung ist", "mein erster Job (Steuerklasse I bis V)", "ein weiterer Job (Klasse VI)"),
      ]),
      abschnitt("Sozialversicherung", [
        feld("Versicherungsnummer der Rentenversicherung", p?.svNummer),
        feld("Krankenkasse", p?.krankenkasse),
        wahl("Versichert", "gesetzlich", "freiwillig gesetzlich", "privat", "in der Familie"),
        wahl("Kinder", "keine", "ja, Nachweis liegt bei"),
        wahl("Rente", "nein", "Altersrente", "andere Rente"),
        minijob
          ? wahl("Ich bin außerdem", "Schüler", "Student", "hauptberuflich angestellt", "selbstständig", "arbeitslos", "nichts davon")
          : wahl("Ich studiere", "nein", "ja, Bescheinigung liegt bei"),
        ...(minijob ? [wahl("Beitrag zur Rentenversicherung", "ich zahle ihn", "Befreiung beantragt, Antrag liegt bei")] : []),
      ]),
      beschaeftigungen(minijob),
      ERKLAERUNG,
      abschnitt("Vom Arbeitgeber auszufüllen", [
        feld("Eintritt", p ? formatDate(p.eintritt) : ""),
        feld("Tätigkeit"),
        wahl("Vertrag", "unbefristet", "befristet bis"),
        feld("Stunden in der Woche", p && p.wochenstunden > 0 ? formatDecimal(p.wochenstunden) : ""),
        feld("Lohn", lohnText(p)),
        wahl("Schulabschluss", "ohne", "Haupt-/Volksschule", "mittlere Reife", "Abitur", "unbekannt"),
        wahl("Ausbildung", "ohne", "Berufsausbildung", "Meister, Techniker", "Bachelor", "Master, Diplom", "Promotion", "unbekannt"),
      ]),
    ],
    unterschrift: UNTERSCHRIFT,
  };
}

function lohnText(p: VorlagePerson | null): string {
  if (!p) return "";
  return p.stundenlohn === null ? `${formatEuro(p.monatsgehalt)} brutto im Monat` : `${formatEuro(p.stundenlohn)} brutto je Stunde`;
}

function kinder({ firma, person: p, heute }: Grundlage): Blatt {
  const zeilen = Array.from({ length: 5 }, (_, i) => feld(`${i + 1}. Kind: Vorname, Geburtsdatum`));
  return {
    titel: "Erklärung zu Kindern für die Pflegeversicherung",
    firma,
    stand: heute,
    einleitung:
      "Eltern zahlen weniger Beitrag zur Pflegeversicherung. Ab dem zweiten Kind sinkt er für jedes Kind unter 25 Jahren weiter, bis zum fünften (§ 55 Abs. 3 SGB XI). Es zählen leibliche Kinder, Adoptiv-, Stief- und Pflegekinder, auch wenn sie nicht mehr zu Hause wohnen.",
    angaben: [
      { name: "Name", wert: name(p) },
      { name: "Geburtsdatum", wert: p ? formatDate(p.geburtsdatum) : "" },
    ],
    abschnitte: [
      abschnitt("Meine Kinder", [wahl("Ich habe", "keine Kinder", "Kinder, auch erwachsene"), ...zeilen]),
      {
        titel: "Nachweis",
        punkte: [
          {
            text: "Der Arbeitgeber kann die Kinder digital beim Bundeszentralamt für Steuern abfragen. Klappt das nicht, legst du eine Kopie bei: Geburtsurkunde, Abstammungsurkunde, Bescheinigung über den Kindergeldbezug, Adoptionsurkunde, bei Stiefkindern Heiratsurkunde und Meldebescheinigung.",
          },
          {
            text: "Reichst du den Nachweis in den ersten sechs Monaten nach der Geburt ein, gilt er ab dem Monat der Geburt, sonst ab dem Monat nach dem Nachweis (§ 55 Abs. 3a SGB XI).",
          },
          { text: "Meine Angaben stimmen. Kommt ein Kind dazu oder ändert sich etwas, teile ich es sofort mit." },
        ],
      },
      abschnitt("Vom Arbeitgeber auszufüllen", [feld("Nachweis eingegangen am"), wahl("Art", "digital abgefragt", "Kopie liegt in der Akte")]),
    ],
    unterschrift: UNTERSCHRIFT,
  };
}

function rvBefreiung({ firma, person: p, heute }: Grundlage): Blatt {
  return {
    titel: "Befreiung von der Rentenversicherung",
    firma,
    stand: heute,
    einleitung: "Antrag nach § 6 Abs. 1b SGB VI für einen Minijob. Er geht an den Arbeitgeber, nicht an die Rentenversicherung.",
    angaben: [
      { name: "Name", wert: name(p) },
      { name: "Anschrift", wert: anschrift(p) },
      { name: "Versicherungsnummer", wert: p?.svNummer ?? "" },
    ],
    abschnitte: [
      {
        titel: "Antrag",
        punkte: [
          {
            text: "Ich beantrage die Befreiung von der Versicherungspflicht in der Rentenversicherung für meine geringfügig entlohnte Beschäftigung und verzichte damit auf den Erwerb von Pflichtbeitragszeiten.",
          },
          {
            text: "Der Antrag gilt für alle Minijobs, die ich gleichzeitig habe. Ich sage den anderen Arbeitgebern Bescheid. Die Befreiung bindet mich, solange ich beschäftigt bin; ich kann sie einmal aufheben lassen, danach nicht noch einmal beantragen (§ 6 Abs. 6 SGB VI).",
          },
        ],
      },
      {
        titel: "Was du damit aufgibst",
        punkte: [
          {
            text: "Ohne den eigenen Beitrag von 3,6 % zählen die Monate nicht voll für die Wartezeiten der Rente, für Reha-Leistungen, die Erwerbsminderungsrente und die Riester-Förderung. Der Anspruch auf Übergangsgeld und die Altersrente wachsen langsamer.",
          },
          { text: "Lass dich vorher kostenlos beraten: Deutsche Rentenversicherung, Telefon 0800 1000 4800. Halt deine Versicherungsnummer bereit." },
        ],
      },
      abschnitt(
        "Vom Arbeitgeber auszufüllen",
        [feld("Eingegangen am"), feld("Befreiung wirkt ab dem"), feld("Gemeldet an die Minijob-Zentrale am")],
        "Die Befreiung gilt ab Beginn des Monats, in dem der Antrag eingeht, wenn sie mit der nächsten Abrechnung, spätestens nach sechs Wochen, gemeldet ist (§ 6 Abs. 4 SGB VI). Der Antrag bleibt mit dem Eingangsdatum in der Personalakte (§ 8 Abs. 2 Nr. 4a BVV).",
      ),
    ],
    unterschrift: UNTERSCHRIFT,
  };
}

const LINIE = "______________________________";

function arbeitsvertrag({ firma, person: p, heute }: Grundlage): Blatt {
  const oder = (wert: string | null | undefined) => (wert ? wert : LINIE);
  const wochentage = p && p.arbeitstage > 0 ? `, verteilt auf ${p.arbeitstage} Tage` : "";
  const para = (kopf: string, ...texte: string[]) => ({ kopf, text: texte.join(" ") });
  return {
    titel: "Arbeitsvertrag (Muster)",
    firma,
    stand: heute,
    einleitung:
      "Muster für einen unbefristeten Vertrag ohne Tarifbindung. Es enthält, was nach § 2 Nachweisgesetz festzuhalten ist, und ersetzt keine Rechtsberatung. Streich, was nicht passt, und lass den Vertrag prüfen, wenn etwas Besonderes gelten soll.",
    angaben: [
      { name: "Arbeitgeber", wert: `${firma.name}, ${firma.strasse}, ${firma.plz} ${firma.ort}` },
      { name: "Beschäftigte Person", wert: p ? `${name(p)}, ${anschrift(p)}` : "" },
    ],
    abschnitte: [
      {
        titel: "Vereinbarung",
        punkte: [
          para(
            "1. Beginn und Probezeit",
            `Das Arbeitsverhältnis beginnt am ${oder(p && formatDate(p.eintritt))}. Die ersten sechs Monate sind Probezeit; in ihr können beide mit zwei Wochen Frist kündigen.`,
          ),
          para(
            "2. Tätigkeit und Ort",
            `Die Tätigkeit ist: ${LINIE}. Arbeitsort ist ${firma.ort || LINIE}. Der Arbeitgeber kann eine andere, gleichwertige Tätigkeit zuweisen, wenn sie zumutbar ist.`,
          ),
          para(
            "3. Arbeitszeit",
            `Die regelmäßige Arbeitszeit beträgt ${oder(p && p.wochenstunden > 0 ? formatDecimal(p.wochenstunden) : null)} Stunden in der Woche${wochentage}. Pausen und Ruhezeiten richten sich nach dem Arbeitszeitgesetz: 30 Minuten Pause ab sechs Stunden, 45 Minuten ab neun Stunden, elf Stunden Ruhe zwischen zwei Arbeitstagen. Überstunden sind auf Anordnung zu leisten, soweit sie zumutbar sind.`,
          ),
          para(
            "4. Vergütung",
            `Die Vergütung beträgt ${oder(lohnText(p))}. Sie ist am Ende des Monats fällig und wird überwiesen. Angeordnete Überstunden werden mit dem Stundenlohn bezahlt oder in Freizeit ausgeglichen. Zuschläge, Prämien und Sonderzahlungen: ${LINIE}.`,
          ),
          para(
            "5. Urlaub",
            `Der Urlaub beträgt ${oder(p && p.urlaubstage !== null ? tageText(p.urlaubstage) : null)} Arbeitstage im Kalenderjahr. Darin ist der gesetzliche Mindesturlaub enthalten. Beginnt oder endet das Arbeitsverhältnis im Jahr, wird der Teil über dem gesetzlichen Urlaub anteilig gewährt.`,
          ),
          para(
            "6. Krankheit",
            "Eine Arbeitsunfähigkeit und ihre voraussichtliche Dauer sind am ersten Tag vor Arbeitsbeginn mitzuteilen. Dauert sie länger als drei Kalendertage, ist sie spätestens am folgenden Arbeitstag ärztlich feststellen zu lassen. Der Lohn läuft nach dem Entgeltfortzahlungsgesetz weiter.",
          ),
          para(
            "7. Nebentätigkeit und Verschwiegenheit",
            "Jede weitere Beschäftigung ist vorher anzuzeigen. Betriebs- und Geschäftsgeheimnisse sind auch nach dem Ende des Arbeitsverhältnisses vertraulich zu behandeln.",
          ),
          para(
            "8. Fortbildung und Altersvorsorge",
            `Ein Anspruch auf Fortbildung, die der Arbeitgeber stellt: ${LINIE}. Versorgungsträger einer betrieblichen Altersversorgung: ${LINIE}.`,
          ),
          para(
            "9. Kündigung",
            "Nach der Probezeit gelten für beide die gesetzlichen Fristen des § 622 BGB: vier Wochen zum Fünfzehnten oder zum Ende eines Monats, für den Arbeitgeber mit der Dauer der Beschäftigung länger. Die Kündigung muss schriftlich mit Unterschrift erfolgen; E-Mail reicht nicht (§ 623 BGB). Wer sich gegen eine Kündigung wehren will, muss innerhalb von drei Wochen nach ihrem Zugang Klage beim Arbeitsgericht erheben (§ 4 KSchG).",
          ),
          para(
            "10. Ende mit der Rente und Verfall",
            "Das Arbeitsverhältnis endet ohne Kündigung mit dem Monat, in dem die Regelaltersgrenze erreicht wird. Ansprüche verfallen, wenn sie nicht innerhalb von drei Monaten nach Fälligkeit in Textform geltend gemacht sind; das gilt nicht für den Mindestlohn, für Ansprüche aus Vorsatz und für Schäden an Leben, Körper oder Gesundheit.",
          ),
          para("11. Tarifverträge und Betriebsvereinbarungen", `Anzuwenden sind: ${LINIE}.`),
        ],
      },
      {
        titel: "Hinweise für den Arbeitgeber",
        punkte: [
          {
            text: "Name, Vergütung und Arbeitszeit sind spätestens am ersten Arbeitstag schriftlich nachzuweisen, das Übrige nach sieben Tagen oder einem Monat (§ 2 Abs. 1 NachwG). Textform per E-Mail reicht, wenn die Person den Empfang bestätigt, aber nicht in Branchen nach § 2a SchwarzArbG, etwa Bau, Gastronomie und Reinigung.",
          },
          {
            text: "Eine Befristung gilt nur, wenn beide sie vor Arbeitsbeginn auf Papier unterschrieben haben (§ 14 Abs. 4 TzBfG). Für das Ende mit der Regelaltersgrenze genügt Textform (§ 41 Abs. 2 SGB VI).",
          },
        ],
      },
    ],
    unterschrift: ["Ort, Datum, Arbeitgeber", "Ort, Datum, beschäftigte Person"],
  };
}

const ZUM_ARZT: Record<number, string> = {
  1: "Du brauchst ab dem ersten Tag ein Attest. Geh deshalb noch am selben Tag zum Arzt oder ruf in der Praxis an.",
  2: "Bist du am zweiten Tag noch krank, brauchst du ab dann ein Attest.",
  3: "Bist du am dritten Tag noch krank, brauchst du ab dann ein Attest.",
  4: "Dauert die Krankheit länger als drei Kalendertage, lässt du sie spätestens am Arbeitstag danach ärztlich feststellen.",
};

function krankmelden({ firma, betrieb, heute }: Grundlage): Blatt {
  const wen = [betrieb.ansprechpartner, betrieb.telefon].filter(Boolean).join(", ");
  const punkt = (kopf: string, text: string) => ({ kopf, text });
  return {
    titel: "So meldest du dich krank",
    firma,
    stand: heute,
    angaben: [{ name: "Du rufst an bei", wert: wen }],
    abschnitte: [
      {
        titel: "Schritt für Schritt",
        punkte: [
          punkt(
            "1. Sofort Bescheid sagen",
            "Melde dich am ersten Tag vor Arbeitsbeginn und sag, wie lange es voraussichtlich dauert. Was dir fehlt, musst du nicht sagen.",
          ),
          punkt("2. Zum Arzt", `${ZUM_ARZT[betrieb.attestAbTag]!} Wochenenden und Feiertage zählen mit.`),
          punkt(
            "3. Zeiten durchgeben",
            "Bist du gesetzlich versichert, schickt die Praxis die Krankmeldung an deine Krankenkasse, und wir fragen sie dort ab. Einen gelben Schein musst du nicht abgeben. Sag uns, von wann bis wann du krankgeschrieben bist.",
          ),
          punkt(
            "4. Länger krank",
            "Geh vor dem letzten Tag der Krankmeldung wieder in die Praxis und sag uns Bescheid. Zwischen zwei Krankmeldungen darf kein Tag fehlen, sonst verlierst du womöglich Krankengeld.",
          ),
        ],
      },
      {
        titel: "Dann brauchen wir ein Papier von dir",
        punkte: [
          { text: "Du bist privat versichert, die Praxis hat keine Kassenzulassung, oder du warst im Ausland beim Arzt." },
          { text: "Dein Kind ist krank: Gib uns die Bescheinigung der Kinderarztpraxis." },
        ],
      },
      {
        titel: "Gut zu wissen",
        punkte: [
          { text: "Minijob: Nenn uns deine Krankenkasse. Die Minijob-Zentrale kann uns die Krankmeldung nicht geben." },
          { text: "Krank im Urlaub: Mit einem Attest ab dem ersten Tag bekommst du die Urlaubstage zurück (§ 9 BUrlG)." },
          { text: "Lohn: Er läuft bis zu sechs Wochen weiter, wenn du seit mindestens vier Wochen bei uns bist. Danach zahlt die Krankenkasse Krankengeld." },
          { text: "Unfall bei der Arbeit oder auf dem Weg: Sag es uns sofort und geh zum Durchgangsarzt." },
        ],
      },
    ],
  };
}

export const LOHN_VORLAGEN = {
  personalbogen: { name: "Personalfragebogen", hilfe: "Für Angestellte mit Sozialversicherung", blatt: (g: Grundlage) => personalbogen(g, false) },
  "personalbogen-minijob": {
    name: "Personalfragebogen Minijob",
    hilfe: "Auch für kurzfristige Beschäftigung, mit weiteren Jobs",
    blatt: (g: Grundlage) => personalbogen(g, true),
  },
  kinder: { name: "Erklärung zu Kindern", hilfe: "Für den Beitrag zur Pflegeversicherung", blatt: kinder },
  "rv-befreiung": { name: "Antrag auf Befreiung von der Rentenversicherung", hilfe: "Im Minijob, mit den Folgen und dem Eingangsvermerk", blatt: rvBefreiung },
  arbeitsvertrag: { name: "Arbeitsvertrag, Muster", hilfe: "Unbefristet, mit allem, was das Nachweisgesetz verlangt", blatt: arbeitsvertrag },
  krankmelden: { name: "Merkblatt zur Krankmeldung", hilfe: "Für alle Beschäftigten: wen anrufen, wann zum Arzt, was wir brauchen", blatt: krankmelden },
  kurzarbeit: {
    name: "Vereinbarung über Kurzarbeit, Muster",
    hilfe: "Zusatz zum Arbeitsvertrag, wenn kein Betriebsrat oder Tarifvertrag sie regelt",
    blatt: kurzarbeitVereinbarung,
  },
  arbeitgebersignal: {
    name: "Schreiben ans Finanzamt, Arbeitgebersignal",
    hilfe: "Damit du Beschäftigte zu ELStAM anmelden kannst, mit deiner Steuernummer",
    nurFirma: true,
    blatt: arbeitgebersignal,
  },
} as const satisfies Record<string, { name: string; hilfe: string; nurFirma?: true; blatt: (g: Grundlage) => Blatt }>;
export type LohnVorlage = keyof typeof LOHN_VORLAGEN;
