import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { formatEuro } from "../money.ts";
import {
  type DeuevMeldung,
  empfaengerAbschnitt,
  entgeltAbschnitt,
  feld,
  fertig,
  FORMULAR,
  type Grund,
  meldesachverhalt,
  type MeldungenEingabe,
  meldungGegenstand,
  nameVon,
  ohneNummerAbschnitt,
  personAbschnitt,
  pflicht,
  steuerAbschnitt,
} from "./abschnitte.ts";
import { gerechnetePersonengruppe, schluesselHinweise } from "./beitragsnachweis.ts";
import { abmeldungFrist, anmeldungFrist, jahresmeldungFrist } from "./termine.ts";
import { datumText, type SvPerson } from "./typen.ts";
import { type Unterbrechung, unterbrechungen } from "./unterbrechungen.ts";
import { personAm, WECHSEL, zeitraeume, type Zeitraum } from "./zeitraeume.ts";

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

const FORTSETZUNG = {
  "4": "nach unbezahlter Freistellung",
  "6": "Wechsel des Abrechnungsprogramms",
  insolvenz: "beim Insolvenzverwalter weiterbeschäftigt",
  frei: "in der Insolvenz freigestellt",
};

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
      titel: `Anmeldung ${nameVon(p)} (${anlass ? `ab ${datumText(beginn)}, ${zeitraum?.fortsetzung ? FORTSETZUNG[zeitraum.fortsetzung] : WECHSEL[anlass]}` : `Beginn ${datumText(beginn)}`})`,
      formular: FORMULAR[grund],
      anlass: beginn,
      frist: anmeldungFrist(beginn, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p, nummerErsetzt), ...stattNummer, meldesachverhalt(grund, p, beginn, null)],
    },
    [...ohneVersicherungsnummer(p), ...schluesselHinweise(p), ...(gerechnetePersonengruppe(p) === "110" ? [KURZFRISTIG] : [])],
  );
}

const KURZFRISTIG =
  "Die Minijob-Zentrale antwortet auf die Anmeldung, ob es im Jahr schon eine kurzfristige Beschäftigung gab (§ 13 Abs. 2 DEÜV). Wenn ja, trag sie unter „Weitere Beschäftigungen“ ein; dann zählt OpenBuch die Tage zusammen.";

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

/** Unterbrechung, die am Tag noch läuft */
const laufende = (e: MeldungenEingabe, tag: string): Unterbrechung | undefined =>
  unterbrechungen(e.anlaesse).find((u) => u.von <= tag && (u.bis === null || u.bis >= tag));

/** Beginn eines Meldezeitraums bis `bis`: nach dem Jahreswechsel (§ 5 Abs. 3 DEÜV) und nach dem, was eine Unterbrechung schon gemeldet hat */
export const meldebeginn = (e: MeldungenEingabe, von: string, bis: string): string =>
  unterbrechungen(e.anlaesse)
    .filter((u) => u.bis !== null && u.bis < bis && u.von > von)
    .map((u) => addDays(u.bis!, 1))
    .concat(von, monatsgrenzen(Number(bis.slice(0, 4)), 1).erster)
    .sort()
    .at(-1)!;

const TEXT_ENDE = {
  ...WECHSEL,
  "4": "länger als einen Monat unbezahlt frei",
  "6": "ein anderes Programm rechnet ab",
  insolvenz: "Tag vor der Insolvenz",
  frei: "Tag vor Insolvenz oder Freistellung",
};

/** Grund der Abmeldung: in der Insolvenz 33 bei Weiterbeschäftigung, 71 und 72 bei Freistellung (§ 8a DEÜV, Anlage 1 des Rundschreibens) */
function abmeldegrund({ ende, fortsetzung }: Zeitraum): Grund {
  if (ende === "insolvenz") return "33";
  if (ende === "frei") return "71";
  if (ende === null) return fortsetzung === "frei" ? "72" : "30";
  return `3${ende}`;
}

/** Monate, die der Beschluss oder die Freistellung mitten durchtrennt: Eine Abrechnung gibt es nur für den ganzen Monat */
function geteilteMonate(z: Zeitraum, bis: string): string[] {
  const inInsolvenz = (art: Zeitraum["ende"] | Zeitraum["fortsetzung"]) => art === "insolvenz" || art === "frei";
  const monatsende = monatsgrenzen(Number(bis.slice(0, 4)), Number(bis.slice(5, 7))).letzter;
  return [
    ...(inInsolvenz(z.fortsetzung) && !z.von.endsWith("-01") && z.von.slice(0, 4) === bis.slice(0, 4) ? [z.von.slice(0, 7)] : []),
    ...(inInsolvenz(z.ende) && z.bis === bis && bis !== monatsende ? [bis.slice(0, 7)] : []),
  ];
}

/** Entgelt des Meldezeitraums; einen geteilten Monat trägt der Nutzer selbst auf */
function entgeltImZeitraum(e: MeldungenEingabe, p: SvPerson, z: Zeitraum, von: string, bis: string): ReturnType<typeof entgeltAbschnitt> {
  const geteilt = geteilteMonate(z, bis);
  const ganz = entgeltAbschnitt(e, p, von, bis);
  if (geteilt.length === 0) return ganz;
  const im = (monat: string) => e.abrechnungen.find((a) => a.jahr === Number(monat.slice(0, 4)) && a.monat === Number(monat.slice(5)))?.sv.bemessung.rvAv;
  return {
    von: ganz.von,
    abschnitt: { titel: "Entgelt", felder: [pflicht("Beitragspflichtiges Bruttoarbeitsentgelt in Euro", "", "siehe Hinweise")] },
    hinweise: [
      ...ganz.hinweise,
      ...geteilt.map((monat) => {
        const betrag = im(monat);
        const text = `${monat.slice(5)}/${monat.slice(0, 4)}`;
        return `Im Monat ${text} liegt der Schnitt mitten im Monat${betrag === undefined ? "" : `; abgerechnet sind ${formatEuro(betrag)}`}. Teil das Entgelt auf die Tage davor und danach auf und trag zu diesem Zeitraum nur seinen Teil ein.`;
      }),
    ],
  };
}

/** Ob An- und Abmeldung zusammen gehen (§ 8 Abs. 2 DEÜV): Ende vor der Frist der Anmeldung, und die ist noch nicht abgegeben */
function gehenZusammen(e: MeldungenEingabe, z: Zeitraum): boolean {
  if (!e.gemeldet || z.bis === null || z.beginn || z.ende || z.bis.slice(0, 4) !== z.von.slice(0, 4)) return false;
  return z.bis <= anmeldungFrist(z.von, e.zahltage) && !e.gemeldet(meldungGegenstand("anmeldung", e.employeeId, z.von));
}

export function abmeldung(e: MeldungenEingabe, zeitraum: Zeitraum | undefined = zeitraeume(e, e.person.lohn.eintritt).at(-1)): DeuevMeldung | null {
  const ende = zeitraum?.bis;
  if (!zeitraum || !ende) return null;
  const anlass = zeitraum.ende;
  const zusammen = gehenZusammen(e, zeitraum);
  const offeneUnterbrechung = laufende(e, ende);
  const grund: Grund = zusammen ? "40" : abmeldegrund(zeitraum);
  const p = personAm(e, ende);
  const von = meldebeginn(e, zeitraum.von, ende);
  const entgelt = offeneUnterbrechung ? inUnterbrechung(offeneUnterbrechung) : entgeltImZeitraum(e, p, zeitraum, von, ende);
  return fertig(
    {
      gegenstand: meldungGegenstand("abmeldung", e.employeeId, ende),
      art: "abmeldung",
      grund,
      titel: zusammen
        ? `An- und Abmeldung ${nameVon(p)} (${datumText(zeitraum.von)} bis ${datumText(ende)})`
        : `Abmeldung ${nameVon(p)} (${anlass ? `bis ${datumText(ende)}, ${TEXT_ENDE[anlass]}` : `Ende ${datumText(ende)}`})`,
      formular: FORMULAR[grund],
      anlass: ende,
      // Beim Wechsel gilt für beide Meldungen die Frist der Anmeldung (§ 12 Abs. 4 DEÜV)
      frist: zusammen
        ? anmeldungFrist(zeitraum.von, e.zahltage)
        : anlass && anlass in WECHSEL
          ? anmeldungFrist(addDays(ende, 1), e.zahltage)
          : abmeldungFrist(ende, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt(grund, p, entgelt.von, ende), entgelt.abschnitt, ...steuerAbschnitt(e, p)],
    },
    [
      ...entgelt.hinweise,
      ...schluesselHinweise(p),
      ...(anlass === "6" ? ["Die Abmeldung beim Wechsel des Programms ist freiwillig; das neue Programm meldet dann mit Grund 13 an."] : []),
      ...(grund === "71"
        ? ["Steht das rechtliche Ende schon fest, kannst du die Meldung 72 gleich mit abgeben. Gemeldet wird auch Lohn, der noch nicht gezahlt ist."]
        : []),
      ...(grund === "72" ? ["Hier steht das Entgelt seit der Freistellung, auf das die Person Anspruch hat, auch wenn es nicht gezahlt ist."] : []),
      ...(anlass === "insolvenz" ? ["Mit einer neuen Betriebsnummer des Insolvenzverwalters gelten statt 33 und 13 die Gründe 30 und 10."] : []),
    ],
  );
}

/** Die Beschäftigung endet, während eine Unterbrechung gemeldet ist: Welcher Zeitraum dann gilt, sagt die Krankenkasse */
function inUnterbrechung(u: Unterbrechung): ReturnType<typeof entgeltAbschnitt> {
  return {
    von: null,
    abschnitt: { titel: "Entgelt", felder: [pflicht("Beitragspflichtiges Bruttoarbeitsentgelt in Euro", "", "siehe Hinweise")] },
    hinweise: [
      `Die Beschäftigung endet in der Unterbrechung seit ${datumText(u.von)}. Das Entgelt davor steht schon in der Meldung ${u.grund}; frag die Krankenkasse, welchen Zeitraum sie in dieser Abmeldung erwartet.`,
    ],
  };
}

export function jahresmeldung(e: MeldungenEingabe, jahr: number, zeitraum: Zeitraum | undefined = zeitraeume(e, `${jahr}-12-31`).at(-1)): DeuevMeldung {
  const bis = `${jahr}-12-31`;
  const p = personAm(e, bis);
  const von = meldebeginn(e, zeitraum?.von ?? p.lohn.eintritt, bis);
  const entgelt = zeitraum ? entgeltImZeitraum(e, p, zeitraum, von, bis) : entgeltAbschnitt(e, p, von, bis);
  const grund: Grund = zeitraum?.fortsetzung === "frei" ? "70" : "50";
  return fertig(
    {
      gegenstand: meldungGegenstand("jahresmeldung", e.employeeId, String(jahr)),
      art: "jahresmeldung",
      grund,
      titel: `Jahresmeldung ${jahr} ${nameVon(p)}`,
      formular: FORMULAR[grund],
      anlass: bis,
      frist: jahresmeldungFrist(jahr, e.zahltage),
      abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt(grund, p, entgelt.von, bis), entgelt.abschnitt, ...steuerAbschnitt(e, p)],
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
      // Eine Freistellung in der Insolvenz ist kein neuer Beginn: Es folgen nur Jahresmeldung und Entgeltmeldung
      ...(ab?.grund === "40" || z.fortsetzung === "frei" ? [] : [anmeldung(e, z)]),
      ...(z.von === eintritt && e.sofortmeldung !== false ? [sofortmeldung(e)] : []),
      // Was vor einer laufenden Unterbrechung lag, ist mit ihr gemeldet
      ...jahreMitJahresmeldung(z, bisJahr)
        .filter((jahr) => !laufende(e, monatsgrenzen(jahr, 12).letzter))
        // Kurzfristig Beschäftigte bekommen keine (§ 28a Abs. 9 Satz 2 SGB IV), nur die zur Unfallversicherung
        .filter((jahr) => gerechnetePersonengruppe(personAm(e, `${jahr}-12-31`)) !== "110")
        .map((jahr) => jahresmeldung(e, jahr, z)),
      ...(ab ? [ab] : []),
    ];
  });
}
