import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import {
  type DeuevMeldung,
  empfaengerAbschnitt,
  entgeltAbschnitt,
  feld,
  fertig,
  FORMULAR,
  meldesachverhalt,
  type MeldungenEingabe,
  meldungGegenstand,
  nameVon,
  ohneNummerAbschnitt,
  personAbschnitt,
  pflicht,
  vollerEuro,
} from "./abschnitte.ts";
import { MINIJOB_ZENTRALE, schluesselHinweise } from "./beitragsnachweis.ts";
import { meldebeginn } from "./meldungen.ts";
import { abmeldungFrist, anmeldungFrist } from "./termine.ts";
import { type Abschnitt, datumText, type SvAbrechnung, type SvAnlass, type SvPerson } from "./typen.ts";
import { endeErsterVollerMonat, unterbrechungen, vollerKalendermonat } from "./unterbrechungen.ts";
import { uvMeldungen, type WeitereEingabe } from "./uv.ts";
import { personAm, zeitraeume } from "./zeitraeume.ts";

/*
 * Weitere Meldungen und Formulare des SV-Meldeportals zum Abtippen: Unterbrechung (51 bis 53), Einmalzahlung (54),
 * Elternzeit (17 und 37), Unfallversicherung (92), Abfrage der Versicherungsnummer, A1 und Betriebsdaten; dazu zwei Prüfungen
 * ohne Formular: die Mitgliedschaft bei der Kasse und die Nachweise über Kinder. Quelle ist das gemeinsame Rundschreiben
 * „Meldeverfahren zur Sozialversicherung“ in der Fassung vom 26.06.2024 (Ziffern 1.1.7, 1.1.9, 1.1.12, 1.1.14) mit DEÜV.
 */

const jahrVon = (tag: string) => Number(tag.slice(0, 4));
const versichert = (p: SvPerson) => p.lohn.art !== "ggf";
const beschaeftigtAm = (e: MeldungenEingabe, tag: string) =>
  e.person.lohn.eintritt <= tag && (e.person.lohn.austritt === null || e.person.lohn.austritt >= tag);

function unterbrechungsmeldungen(e: MeldungenEingabe): DeuevMeldung[] {
  return unterbrechungen(e.anlaesse).flatMap((u) => {
    const letzter = addDays(u.von, -1);
    const zeitraum = zeitraeume(e, letzter).find((z) => z.von <= letzter && (z.bis === null || z.bis >= letzter));
    // Beginnt sie mit dem Jahr oder der Beschäftigung, war davor nichts zu melden
    if (!zeitraum || u.von.endsWith("-01-01")) return [];
    const p = personAm(e, letzter);
    const entgelt = entgeltAbschnitt(e, p, meldebeginn(e, zeitraum.von, letzter), letzter);
    const { austritt } = e.person.lohn;
    const ende = endeErsterVollerMonat(u.von);
    const gegenstand = meldungGegenstand("unterbrechung", e.employeeId, u.von);
    return [
      fertig(
        {
          gegenstand,
          art: "unterbrechung",
          grund: u.grund,
          titel: `Unterbrechung ${nameVon(p)} (ab ${datumText(u.von)})`,
          formular: FORMULAR[u.grund],
          anlass: u.von,
          // § 9 DEÜV: zwei Wochen nach dem ersten vollen Kalendermonat, nach einem Ende bis dahin sechs Wochen danach
          frist: austritt && austritt <= ende ? addDays(austritt, 42) : addDays(ende, 14),
          abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt(u.grund, p, entgelt.von, letzter), entgelt.abschnitt],
        },
        [
          ...entgelt.hinweise,
          ...schluesselHinweise(p),
          "Trag die Monate ohne Lohn in den Stammdaten unter „Kein Lohn in OpenBuch“ als ruhend ein, sonst fehlt für sie eine Abrechnung.",
        ],
      ),
    ];
  });
}

/** Monat, dem eine Einmalzahlung beitragsrechtlich gehört, wenn keine spätere Meldung sie enthält (§ 11 Abs. 2 und 3 DEÜV) */
function monatDerEinmalzahlung(e: MeldungenEingabe, a: SvAbrechnung): { von: string; bis: string; warum: string } | null {
  const { erster, letzter } = monatsgrenzen(a.jahr, a.monat);
  const monatVon = (tag: string) => monatsgrenzen(jahrVon(tag), Number(tag.slice(5, 7)));
  const { austritt } = e.person.lohn;
  if (a.sv.einmalig?.vorjahr) {
    const imAustritt = austritt !== null && jahrVon(austritt) === a.sv.einmalig.vorjahr;
    const m = imAustritt ? monatVon(austritt) : monatsgrenzen(a.sv.einmalig.vorjahr, 12);
    const wohin = imAustritt ? "zum letzten Monat der Beschäftigung" : "zum Dezember des Vorjahres";
    return { von: m.erster, bis: m.letzter, warum: `nach der Märzklausel (§ 23a Abs. 4 SGB IV) gehört sie ${wohin}` };
  }
  if (austritt && austritt < erster) {
    const m = monatVon(austritt);
    return { von: m.erster, bis: m.letzter, warum: "sie ist nach dem Ende der Beschäftigung gezahlt" };
  }
  const u = unterbrechungen(e.anlaesse).find((x) => x.von <= erster && (x.bis === null || x.bis >= letzter));
  if (!u) return null;
  const m = monatVon(addDays(u.von, -1));
  return { von: m.erster, bis: m.letzter, warum: "sie ist während einer gemeldeten Unterbrechung gezahlt" };
}

function sondermeldungen(e: MeldungenEingabe): DeuevMeldung[] {
  return e.abrechnungen.flatMap((a) => {
    const betrag = a.sv.einmalig?.vorjahr ? a.sv.einmalig.rvAv : a.sv.bemessung.rvAv;
    const m = a.sv.einmalig && betrag > 0 ? monatDerEinmalzahlung(e, a) : null;
    if (!m) return [];
    const { erster } = monatsgrenzen(a.jahr, a.monat);
    const gezahlt = [...e.zahltage].sort().find((z) => z >= erster) ?? monatsgrenzen(a.jahr, a.monat).letzter;
    const p = { ...personAm(e, m.bis), lohn: { ...a.person.lohn, eintritt: e.person.lohn.eintritt, austritt: e.person.lohn.austritt } };
    return [
      fertig(
        {
          gegenstand: meldungGegenstand("sondermeldung", e.employeeId, erster),
          art: "sondermeldung",
          grund: "54",
          titel: `Einmalzahlung ${nameVon(p)} (gezahlt ${datumText(erster).slice(3)})`,
          formular: FORMULAR["54"],
          anlass: erster,
          frist: abmeldungFrist(gezahlt, e.zahltage),
          abschnitte: [
            empfaengerAbschnitt(p),
            personAbschnitt(p),
            meldesachverhalt("54", p, m.von, m.bis),
            {
              titel: "Entgelt",
              felder: [
                feld("Beitragspflichtiges Bruttoarbeitsentgelt in Euro", vollerEuro(betrag), { hinweis: "volle Euro (§ 5 Abs. 4 DEÜV)" }),
                feld("Kennzeichen Übergangsbereich", a.sv.bemessung.arbeitnehmer === null ? "0" : "1"),
                ...(a.sv.bemessung.arbeitnehmer === null ? [] : [feld("Entgelt Rentenberechnung in Euro", vollerEuro(a.svBrutto))]),
                ...(a.sv.einmalig?.vorjahr ? [feld("Entgelt nach § 23a Abs. 4 SGB IV", "ja", { hinweis: "Kennzeichen der Märzklausel" })] : []),
              ],
            },
          ],
        },
        [
          `Die Einmalzahlung wird gesondert gemeldet: ${m.warum} (§ 11 DEÜV). Als Zeitraum steht der Kalendermonat da, dem sie zugeordnet ist.`,
          ...(a.sv.einmalig?.vorjahr
            ? [
                `Ist die ${e.person.lohn.austritt?.startsWith(`${a.sv.einmalig.vorjahr}-`) ? "Abmeldung" : "Jahresmeldung für das Vorjahr"} noch nicht abgegeben, kann die Zahlung in ihr mit stehen; dann brauchst du diese Meldung nicht.`,
              ]
            : []),
        ],
      ),
    ];
  });
}

/** Beginn (17) und Ende (37) einer Elternzeit, nur für gesetzlich Versicherte; Pflichtversicherte erst ab einem vollen Kalendermonat */
function elternzeitmeldungen(e: MeldungenEingabe, horizont: string): DeuevMeldung[] {
  const { austritt } = e.person.lohn;
  const meldung = (grund: "17" | "37", a: SvAnlass, tag: string, bis: string | null): DeuevMeldung => {
    const p = personAm(e, tag);
    return fertig(
      {
        gegenstand: meldungGegenstand("elternzeit", e.employeeId, `${grund}:${tag}`),
        art: "elternzeit",
        grund,
        titel: `${grund === "17" ? "Beginn" : "Ende"} der Elternzeit ${nameVon(p)} (${datumText(tag)})`,
        formular: `Elternzeit › ${grund === "17" ? "17 Beginn" : "37 Ende"} der Elternzeit`,
        anlass: tag,
        frist: grund === "17" ? anmeldungFrist(tag, e.zahltage) : abmeldungFrist(tag, e.zahltage),
        abschnitte: [
          empfaengerAbschnitt(p),
          personAbschnitt(p),
          ...ohneNummerAbschnitt(p),
          {
            titel: "Elternzeit",
            felder: [feld("Meldegrund", grund), feld("Beginn", datumText(grund === "17" ? tag : a.von)), ...(bis ? [feld("Ende", datumText(bis))] : [])],
          },
        ],
      },
      grund === "37" ? ["Der Beginn ist der aus der ersten Meldung, auch wenn die Elternzeit über das Jahr hinausging."] : [],
    );
  };
  return (e.anlaesse ?? []).flatMap((a) => {
    if (a.art !== "elternzeit" || a.angaben.arbeitet) return [];
    const { lohn } = personAm(e, a.von);
    if (lohn.art !== "beschaeftigt" || lohn.kv.art !== "gesetzlich") return [];
    if (!lohn.kv.freiwillig && !vollerKalendermonat(a.von, a.bis)) return [];
    const ende = austritt && (a.bis === null || austritt < a.bis) ? austritt : a.bis;
    // Eine neue Kasse erfährt den Beginn mit dem Wechsel, die alte bekommt kein Ende
    const neueKasse = zeitraeume(e, horizont).filter((z) => z.beginn === "1" && z.von > a.von && (ende === null || z.von <= ende));
    return [meldung("17", a, a.von, null), ...neueKasse.map((z) => meldung("17", a, z.von, null)), ...(ende ? [meldung("37", a, ende, ende)] : [])];
  });
}

function nummerAbfrage(e: MeldungenEingabe): DeuevMeldung[] {
  const p = e.person;
  if (p.svNummer || !versichert(p)) return [];
  const { eintritt } = p.lohn;
  const [, ...ohneNummer] = personAbschnitt(p, true).felder;
  return [
    fertig(
      {
        gegenstand: meldungGegenstand("versicherungsnummer", e.employeeId, eintritt),
        art: "versicherungsnummer",
        grund: "",
        titel: `Versicherungsnummer abfragen für ${nameVon(p)}`,
        formular: "Versicherungsnummer › Abfrage bei der Datenstelle der Rentenversicherung",
        anlass: eintritt,
        frist: anmeldungFrist(eintritt, e.zahltage),
        abschnitte: [{ titel: "Versicherte Person", felder: ohneNummer }, ...ohneNummerAbschnitt(p)],
      },
      ["Trag die Nummer danach in den Stammdaten ein. Findet die Datenstelle keine, geht die Anmeldung mit diesen Angaben ohne Nummer (§ 28a Abs. 3a SGB IV)."],
    ),
  ];
}

/** Nach jeder Anmeldung bei einer Krankenkasse bestätigt sie die Mitgliedschaft elektronisch (§ 175 Abs. 3 SGB V) */
function mitgliedschaften(e: MeldungenEingabe, bis: string): DeuevMeldung[] {
  return zeitraeume(e, bis)
    .filter((z) => (z.beginn === null || z.beginn === "1") && z.von <= bis)
    .flatMap((z) => {
      const p = personAm(e, z.von);
      const angemeldet = [meldungGegenstand("anmeldung", e.employeeId, z.von), ...(z.bis ? [meldungGegenstand("abmeldung", e.employeeId, z.bis)] : [])];
      if (p.lohn.art !== "beschaeftigt" || p.krankenkasseBetriebsnummer === MINIJOB_ZENTRALE.betriebsnummer || !angemeldet.some((g) => e.gemeldet?.(g)))
        return [];
      return [
        fertig(
          {
            gegenstand: meldungGegenstand("mitgliedschaft", e.employeeId, z.von),
            art: "mitgliedschaft",
            grund: "",
            titel: `Mitgliedschaft ${nameVon(p)} bei ${p.krankenkasse || "der Krankenkasse"}`,
            formular: "Postfach › Rückmeldung der Krankenkasse zur Anmeldung",
            anlass: z.von,
            frist: null,
            abschnitte: [
              {
                titel: "Zu vergleichen",
                felder: [
                  pflicht("Krankenkasse", p.krankenkasse),
                  pflicht("Betriebsnummer der Krankenkasse", p.krankenkasseBetriebsnummer),
                  feld("Mitglied seit", datumText(z.von), {
                    hinweis: "bestätigt die Kasse einen anderen Tag oder keine Mitgliedschaft, frag die Person nach ihrer Kasse",
                  }),
                ],
              },
            ],
          },
          [],
        ),
      ];
    });
}

/** Einmal im Jahr: Zahl der Kinder unter 25 und Nachweise für den Beitragsabschlag (§ 55 Abs. 3 und 3a SGB XI) */
function kinderpruefungen(e: MeldungenEingabe, bisJahr: number): DeuevMeldung[] {
  return zeitraeume(e, `${bisJahr}-12-31`)
    .flatMap((z) => Array.from({ length: bisJahr - jahrVon(z.von) + 1 }, (_, i) => jahrVon(z.von) + i))
    .filter((jahr, i, alle) => alle.indexOf(jahr) === i)
    .flatMap((jahr) => {
      const stichtag = `${jahr}-07-01`;
      const p = personAm(e, stichtag);
      const { kinder } = e.person;
      if (!beschaeftigtAm(e, stichtag) || p.lohn.art !== "beschaeftigt" || !(kinder?.length || p.lohn.pflege.kinderUnter25 > 0)) return [];
      const felder = kinder?.length
        ? kinder.map((k) =>
            k.nachweisAm
              ? feld(k.vorname || "Kind", `geboren ${datumText(k.geburtsdatum)}`, { hinweis: `Nachweis vom ${datumText(k.nachweisAm)}` })
              : { ...feld(k.vorname || "Kind", `geboren ${datumText(k.geburtsdatum)}`, { hinweis: "Nachweis fehlt" }), fehlt: true },
          )
        : [
            feld("Kinder unter 25", String(p.lohn.pflege.kinderUnter25), {
              hinweis: "steht nur als Zahl in den Stammdaten; mit Geburtsdatum endet der Abschlag im richtigen Monat",
            }),
          ];
      return [
        fertig(
          {
            gegenstand: meldungGegenstand("kinder", e.employeeId, String(jahr)),
            art: "kinder",
            grund: "",
            titel: `Kinder von ${nameVon(p)} prüfen (${jahr})`,
            formular: "Kein Formular: mit der Person oder der Rückmeldung des Bundeszentralamts für Steuern vergleichen",
            anlass: stichtag,
            frist: null,
            abschnitte: [{ titel: "Kinder", felder }],
          },
          ["OpenBuch bekommt keine Rückmeldung aus dem digitalen Verfahren. Prüf einmal im Jahr, ob Zahl und Nachweise stimmen; danach vermerkst du es hier."],
        ),
      ];
    });
}

function a1Antraege(e: MeldungenEingabe): DeuevMeldung[] {
  return (e.anlaesse ?? [])
    .filter((a) => a.art === "a1")
    .map((a) => {
      const p = personAm(e, a.von);
      const { angaben } = p;
      const einsatz: Abschnitt = {
        titel: "Einsatz",
        felder: [
          pflicht("Staat", a.angaben.staat ?? "", "fehlt am Anlass"),
          feld("Beginn", datumText(a.von)),
          pflicht("Ende", a.bis ? datumText(a.bis) : "", "fehlt am Anlass; eine Entsendung ist auf höchstens 24 Monate begrenzt"),
          pflicht("Name der Stelle im Ausland", a.angaben.stelle ?? "", "fehlt am Anlass"),
          pflicht("Anschrift der Stelle", a.angaben.anschrift ?? "", "fehlt am Anlass"),
        ],
      };
      return fertig(
        {
          gegenstand: meldungGegenstand("a1", e.employeeId, a.von),
          art: "a1",
          grund: "",
          titel: `A1-Bescheinigung ${nameVon(p)} (ab ${datumText(a.von)}${a.angaben.staat ? `, ${a.angaben.staat}` : ""})`,
          formular: "A1-Bescheinigung › Antrag für Beschäftigte",
          anlass: a.von,
          frist: a.von,
          abschnitte: [
            personAbschnitt(p),
            {
              titel: "Weitere Angaben",
              felder: [
                pflicht("Geburtsort", angaben?.geburtsort ?? ""),
                pflicht("Geburtsland", angaben?.geburtsland ?? ""),
                pflicht("Staatsangehörigkeit", angaben?.staatsangehoerigkeit ?? ""),
                pflicht("Krankenkasse", p.krankenkasse),
                feld("Beschäftigt seit", datumText(p.lohn.eintritt)),
              ],
            },
            einsatz,
          ],
        },
        [
          "Beantrag die Bescheinigung vor der Reise; die Person nimmt sie mit. Das Portal fragt außerdem, ob sie jemanden ablöst und wer den Lohn zahlt; das weißt nur du.",
          "Gesetzlich Versicherte beantragen sie bei ihrer Krankenkasse, privat Versicherte bei der Deutschen Rentenversicherung.",
        ],
      );
    });
}

/** Alle weiteren Meldungen und Prüfungen einer Person mit Anlass bis zum Jahr */
export function weitereMeldungen(e: WeitereEingabe, bisJahr: number): DeuevMeldung[] {
  return [
    ...nummerAbfrage(e),
    ...mitgliedschaften(e, `${bisJahr}-12-31`),
    ...unterbrechungsmeldungen(e),
    ...elternzeitmeldungen(e, `${bisJahr}-12-31`),
    ...sondermeldungen(e),
    ...kinderpruefungen(e, bisJahr),
    ...a1Antraege(e),
    ...uvMeldungen(e),
  ].filter((m) => jahrVon(m.anlass) <= bisJahr);
}
