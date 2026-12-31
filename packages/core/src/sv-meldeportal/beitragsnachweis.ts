import { beitragsgruppen, personengruppe } from "../lohnabrechnung/gruppen.ts";
import { monatsgrenzen, monatsname } from "../lohnabrechnung/index.ts";
import type { Cents } from "../money.ts";
import type { SvAnteile } from "../sozialversicherung/index.ts";
import { type Beitragstermine, beitragstermine } from "./termine.ts";
import { type Abschnitt, betragText, datumText, type Einzugsstelle, type Feld, monatsschluessel, type SvAbrechnung, type SvPerson } from "./typen.ts";

/*
 * Beitragsnachweis je Monat und Einzugsstelle zum Abtippen im SV-Meldeportal (Benutzerhandbuch SV-Meldeportal, Stand
 * 01.12.2025, Kap. 4.2: „Beitragsnachweis (Allgemein, Knappschaft, See)“ und „Beitragsnachweis geringfügig
 * Beschäftigte“, https://info.sv-meldeportal.de/wp-content/uploads/de-benutzerhandbuch.pdf). Das Portal rechnet nicht;
 * die Beträge kommen aus den festgeschriebenen Abrechnungen. Inhalt nach § 28f Abs. 3 SGB IV: Beiträge je
 * Beitragsgruppe, Umlagen U1 und U2 und die Insolvenzgeldumlage (TK-Beratungsblatt „Beitragsnachweis“ 07/2026,
 * Abschnitt 1); der kassenindividuelle Zusatzbeitrag steht gesondert (§ 271 Abs. 1a SGB V). Bei Minijobs mit
 * Pauschsteuer gehören die Steuernummer des Arbeitgebers und die Pauschsteuer dazu (§ 28f Abs. 3 Satz 4 SGB IV).
 *
 * Schlüssel der Beitragsgruppen (Gemeinsames Rundschreiben zum gemeinsamen Meldeverfahren, Beitragsgruppenschlüssel):
 * 1000 KV allgemeiner Beitrag, 6000 KV Pauschalbeitrag für geringfügig Beschäftigte, 0100 RV voller Beitrag, 0500 RV
 * Pauschalbeitrag für geringfügig Beschäftigte, 0010 AV voller Beitrag, 0001 PV voller Beitrag, 0050
 * Insolvenzgeldumlage; dazu 3000 KV ermäßigter Beitrag, 0300 RV und 0020 AV halber Beitrag, wenn nur der Arbeitgeber zahlt.
 */

/** Betriebsnummer der Minijob-Zentrale (Deutsche Rentenversicherung Knappschaft-Bahn-See) */
export const MINIJOB_ZENTRALE: Einzugsstelle = { art: "minijob-zentrale", name: "Minijob-Zentrale", betriebsnummer: "98000006" };

/** Einzugsstelle eines Mitarbeiters; der Gesellschafter-Geschäftsführer ohne SV-Pflicht hat keine */
export function einzugsstelle(p: SvPerson): Einzugsstelle | null {
  if (p.lohn.art === "minijob") return MINIJOB_ZENTRALE;
  if (p.lohn.art === "beschaeftigt") return { art: "krankenkasse", name: p.krankenkasse, betriebsnummer: p.krankenkasseBetriebsnummer };
  return null;
}

/** Schlüssel, unter dem Haben den Vermerk „im Portal abgegeben“ zum Beitragsnachweis führt */
export const beitragsnachweisGegenstand = (jahr: number, monat: number, betriebsnummer: string): string =>
  `beitragsnachweis:${monatsschluessel(jahr, monat)}:${betriebsnummer}`;

/** Beitragsgruppenschlüssel und Personengruppe, mit denen Haben gerechnet hat (lohnabrechnung/gruppen.ts) */
export const gerechneteBeitragsgruppen = (p: Pick<SvPerson, "lohn">): string | null => beitragsgruppen(p.lohn);
export const gerechnetePersonengruppe = (p: Pick<SvPerson, "lohn">): string | null => personengruppe(p.lohn);

/** Hinweise, wenn die Schlüssel in den Stammdaten fehlen oder nicht zu dem passen, womit Haben gerechnet hat */
export function schluesselHinweise(p: SvPerson): string[] {
  const name = `${p.vorname} ${p.nachname}`;
  const hinweise: string[] = [];
  const pruefe = (label: string, wert: string, gerechnet: string | null) => {
    if (!gerechnet) return;
    if (!wert) hinweise.push(`${name}: ${label} fehlt in den Stammdaten; Haben hat mit ${gerechnet} gerechnet.`);
    else if (wert !== gerechnet)
      hinweise.push(`${name}: ${label} in den Stammdaten ist ${wert}, Haben hat aber mit ${gerechnet} gerechnet. Prüfen, bevor du abtippst.`);
  };
  pruefe("Der Beitragsgruppenschlüssel", p.beitragsgruppen, gerechneteBeitragsgruppen(p));
  pruefe("Der Personengruppenschlüssel", p.personengruppe, gerechnetePersonengruppe(p));
  return hinweise;
}

const summe = (z: SvAnteile) => z.an + z.ag;
const summeVon = (abrechnungen: SvAbrechnung[], f: (a: SvAbrechnung) => Cents) => abrechnungen.reduce((s, a) => s + f(a), 0);

/** Zeile des Formulars mit ihrem Betrag */
interface Beitragszeile {
  schluessel: string | undefined;
  name: string;
  betrag: Cents;
  hinweis: string | undefined;
}

const beitragsfeld = (schluessel: string | undefined, name: string, betrag: Cents, hinweis?: string): Beitragszeile => ({ schluessel, name, betrag, hinweis });

function alsFeld({ schluessel, name, betrag, hinweis }: Beitragszeile): Feld {
  return { name, wert: betragText(betrag), ...(schluessel ? { schluessel } : {}), ...(hinweis ? { hinweis } : {}) };
}

const ermaessigt = (a: SvAbrechnung) => a.person.lohn.versicherung?.kv === "ermaessigt";
const freiwillig = (a: SvAbrechnung) => a.person.lohn.kv.art === "gesetzlich" && a.person.lohn.kv.freiwillig === true;
const nurBetrieb = (a: SvAbrechnung, zweig: "rv" | "av") => a.person.lohn.versicherung?.[zweig] === "arbeitgeber";

/** Zeilen, die es nur mit Altersrente, voller Erwerbsminderung oder nach der Regelaltersgrenze gibt */
function beitraegeMitRente(a: SvAbrechnung[], pflicht: SvAbrechnung[]): Beitragszeile[] {
  const zeile = (schluessel: string, name: string, wer: SvAbrechnung[], betrag: (x: SvAbrechnung) => Cents) =>
    wer.length > 0 ? [beitragsfeld(schluessel, name, summeVon(wer, betrag))] : [];
  return [
    ...zeile("3000", "Beiträge zur Krankenversicherung, ermäßigter Beitrag", pflicht.filter(ermaessigt), (x) => summe(x.sv.kv)),
    ...zeile(
      "0300",
      "Beiträge zur Rentenversicherung, halber Beitrag",
      a.filter((x) => nurBetrieb(x, "rv")),
      (x) => summe(x.sv.rv),
    ),
    ...zeile(
      "0020",
      "Beiträge zur Arbeitsförderung, halber Beitrag",
      a.filter((x) => nurBetrieb(x, "av")),
      (x) => summe(x.sv.av),
    ),
  ];
}

/** Beiträge freiwilliger Mitglieder stehen im Nachweis in eigenen Feldern neben denen der Pflichtversicherten */
function beitraegeFreiwilliger(a: SvAbrechnung[]): Beitragszeile[] {
  const f = a.filter(freiwillig);
  if (f.length === 0) return [];
  return [
    beitragsfeld(
      undefined,
      "Beiträge zur Krankenversicherung für freiwillig Versicherte",
      summeVon(f, (x) => summe(x.sv.kv)),
      "der Arbeitgeber führt sie ab (Beitragsgruppe 9)",
    ),
    beitragsfeld(
      undefined,
      "Zusatzbeitrag zur Krankenversicherung für freiwillig Versicherte",
      summeVon(f, (x) => summe(x.sv.kvZusatz)),
    ),
    beitragsfeld(
      undefined,
      "Beiträge zur Pflegeversicherung für freiwillig Krankenversicherte",
      summeVon(f, (x) => summe(x.sv.pv)),
    ),
  ];
}

function beitraegeAllgemein(a: SvAbrechnung[]): Beitragszeile[] {
  const pflicht = a.filter((x) => !freiwillig(x));
  return [
    beitragsfeld(
      "1000",
      "Beiträge zur Krankenversicherung, allgemeiner Beitrag",
      summeVon(pflicht, (x) => (ermaessigt(x) ? 0 : summe(x.sv.kv))),
    ),
    beitragsfeld(
      undefined,
      "Zusatzbeitrag zur Krankenversicherung",
      summeVon(pflicht, (x) => summe(x.sv.kvZusatz)),
      "kassenindividuell, gesondert (§ 271 Abs. 1a SGB V)",
    ),
    beitragsfeld(
      "0100",
      "Beiträge zur Rentenversicherung, voller Beitrag",
      summeVon(a, (x) => (nurBetrieb(x, "rv") ? 0 : summe(x.sv.rv))),
    ),
    beitragsfeld(
      "0010",
      "Beiträge zur Arbeitsförderung, voller Beitrag",
      summeVon(a, (x) => (nurBetrieb(x, "av") ? 0 : summe(x.sv.av))),
    ),
    beitragsfeld(
      "0001",
      "Beiträge zur Pflegeversicherung, voller Beitrag",
      summeVon(pflicht, (x) => summe(x.sv.pv)),
      "mit Zuschlag für Kinderlose",
    ),
    ...beitraegeMitRente(a, pflicht),
    ...beitraegeFreiwilliger(a),
    beitragsfeld(
      undefined,
      "Umlage für Krankheitsaufwendungen (U1)",
      summeVon(a, (x) => x.sv.umlagen.u1),
    ),
    beitragsfeld(
      undefined,
      "Umlage für Mutterschaftsaufwendungen (U2)",
      summeVon(a, (x) => x.sv.umlagen.u2),
    ),
    beitragsfeld(
      "0050",
      "Insolvenzgeldumlage",
      summeVon(a, (x) => x.sv.umlagen.insolvenzgeld),
    ),
  ];
}

function beitraegeMinijob(a: SvAbrechnung[]): Beitragszeile[] {
  const befreit = (x: SvAbrechnung) => x.person.lohn.minijob.rvBefreit;
  return [
    beitragsfeld(
      "6000",
      "Pauschalbeiträge zur Krankenversicherung für geringfügig Beschäftigte",
      summeVon(a, (x) => summe(x.sv.kv)),
    ),
    beitragsfeld(
      "0100",
      "Beiträge zur Rentenversicherung, voller Beitrag",
      summeVon(a, (x) => (befreit(x) ? 0 : summe(x.sv.rv))),
      "ohne Befreiung, mit Anteil des Beschäftigten",
    ),
    beitragsfeld(
      "0500",
      "Pauschalbeiträge zur Rentenversicherung für geringfügig Beschäftigte",
      summeVon(a, (x) => (befreit(x) ? summe(x.sv.rv) : 0)),
      "von der Rentenversicherungspflicht befreit",
    ),
    beitragsfeld(
      undefined,
      "Umlage für Krankheitsaufwendungen (U1)",
      summeVon(a, (x) => x.sv.umlagen.u1),
    ),
    beitragsfeld(
      undefined,
      "Umlage für Mutterschaftsaufwendungen (U2)",
      summeVon(a, (x) => x.sv.umlagen.u2),
    ),
    beitragsfeld(
      "0050",
      "Insolvenzgeldumlage",
      summeVon(a, (x) => x.sv.umlagen.insolvenzgeld),
    ),
    beitragsfeld(
      undefined,
      "Einheitliche Pauschsteuer",
      summeVon(a, (x) => x.sv.pauschsteuer),
      "2 % nach § 40a Abs. 2 EStG",
    ),
  ];
}

const zeilenVon = (stelle: Einzugsstelle, a: SvAbrechnung[]): Beitragszeile[] =>
  stelle.art === "minijob-zentrale" ? beitraegeMinijob(a) : beitraegeAllgemein(a);

/** Abschnitt mit den Beträgen je Beitragsgruppe; so heißt er auch in den Vermerken */
export const ABSCHNITT_BEITRAEGE = "Beiträge und Umlagen";

/** Beträge je Zeile des Formulars, benannt wie dort */
export type Zeilenbetraege = Record<string, Cents>;

/** Ein abgegebener und inzwischen ganz abgerechneter Monat: was der Nachweis nannte und was es geworden ist */
export interface AbgegebenerMonat {
  jahr: number;
  monat: number;
  abgegeben: Zeilenbetraege;
  abrechnungen: SvAbrechnung[];
}

/** Beträge der Zeilen aus den Werten eines Vermerks */
export const zeilenbetraege = (felder: readonly { abschnitt: string; name: string; wert: string }[]): Zeilenbetraege =>
  Object.fromEntries(felder.filter((f) => f.abschnitt === ABSCHNITT_BEITRAEGE).map((f) => [f.name, centsAusText(f.wert)]));

/** „-12,34“ aus `betragText` zurück in Cent */
const centsAusText = (text: string): Cents => {
  const cents = Number(text.replace(/[-,]/g, ""));
  return text.startsWith("-") ? -cents : cents;
};

/**
 * Unterschied zwischen Schätzung und Abrechnung (§ 23 Abs. 1 Satz 2 SGB IV: „ein verbleibender Restbeitrag wird zum
 * drittletzten Bankarbeitstag des Folgemonats fällig“). Ein Nachweis enthält selbst schon den Unterschied der Monate davor,
 * deshalb zählt die Summe aller abgerechneten gegen die Summe aller abgegebenen Beträge. Korrekturen aus Vormonaten dürfen in
 * den aktuellen Nachweis einfließen (Gemeinsame Grundsätze Beitragsnachweise ab 2026, Ziffer 6).
 */
export function unterschiedVormonate(stelle: Einzugsstelle, monate: readonly AbgegebenerMonat[]): Zeilenbetraege {
  const summen: Zeilenbetraege = {};
  const plus = (name: string, betrag: Cents) => {
    summen[name] = (summen[name] ?? 0) + betrag;
  };
  for (const m of monate) {
    for (const z of zeilenVon(stelle, m.abrechnungen)) plus(z.name, z.betrag);
    for (const [name, betrag] of Object.entries(m.abgegeben)) plus(name, -betrag);
  }
  return Object.fromEntries(Object.entries(summen).filter(([, betrag]) => betrag !== 0));
}

export interface Beitragsnachweis {
  gegenstand: string;
  jahr: number;
  monat: number;
  einzugsstelle: Einzugsstelle;
  /** Formular im SV-Meldeportal (Bereich Beitragsnachweis) */
  formular: string;
  abschnitte: Abschnitt[];
  /** Zu zahlen: Beiträge des Monats und Unterschied aus den Vormonaten */
  summe: Cents;
  /** Was davon auf die Vormonate entfällt; negativ ist ein Guthaben */
  unterschied: Cents;
  /** Enthält noch Beträge, die nicht festgeschrieben sind */
  geschaetzt: boolean;
  /** Namen der Beschäftigten, deren Beiträge enthalten sind */
  personen: string[];
  termine: Beitragstermine;
  hinweise: string[];
}

/** Woher die voraussichtlichen Beiträge einer Person kommen, solange nichts festgeschrieben ist */
export const SCHAETZUNG_GRUNDLAGEN = { entwurf: "aus dem Entwurf", lohndaten: "aus den Lohndaten", vormonat: "wie im Vormonat" } as const;

export interface GeschaetzteAbrechnung extends SvAbrechnung {
  grundlage: keyof typeof SCHAETZUNG_GRUNDLAGEN;
}

export interface BeitragsnachweisEingabe {
  jahr: number;
  monat: number;
  einzugsstelle: Einzugsstelle;
  /** Festgeschriebene, nicht stornierte Abrechnungen des Monats für diese Einzugsstelle */
  abrechnungen: SvAbrechnung[];
  /** Voraussichtliche Beiträge der übrigen */
  geschaetzt?: GeschaetzteAbrechnung[];
  /** Beschäftigte dieser Einzugsstelle, deren Beiträge sich nicht schätzen lassen */
  ohneAbrechnung: string[];
  /** Unterschied aus den Vormonaten je Zeile, aus `unterschiedVormonate` */
  vormonate?: Zeilenbetraege;
  /** Abgegebene Vormonate, die noch nicht für alle festgeschrieben sind; solange bleibt der ganze Unterschied offen */
  offeneVormonate?: readonly { jahr: number; monat: number }[];
  /** Steuernummer des Arbeitgebers, für die Pauschsteuer im Minijob */
  steuernummer: string;
}

const nameVon = (a: SvAbrechnung) => `${a.person.vorname} ${a.person.nachname}`;

function nachweisHinweise(e: BeitragsnachweisEingabe, unterschied: Cents): string[] {
  const geschaetzt = e.geschaetzt ?? [];
  const alle = [...e.abrechnungen, ...geschaetzt];
  return [
    ...(e.ohneAbrechnung.length > 0
      ? [
          `Ohne festgeschriebene Abrechnung nicht enthalten: ${e.ohneAbrechnung.join(", ")}. Aus den Lohndaten lässt sich der Monat nicht rechnen; erst abrechnen und festschreiben, dann abtippen.`,
        ]
      : []),
    ...(geschaetzt.length > 0
      ? [
          `Voraussichtliche Beiträge (§ 23 Abs. 1 SGB IV), noch nicht festgeschrieben: ${geschaetzt.map((g) => `${nameVon(g)} ${SCHAETZUNG_GRUNDLAGEN[g.grundlage]}`).join(", ")}. Was die Abrechnung daran ändert, kommt in den nächsten Nachweis.`,
        ]
      : []),
    ...(e.offeneVormonate?.length
      ? [
          `Der Unterschied aus den Vormonaten fehlt noch: ${e.offeneVormonate.map((m) => monatsname(m.jahr, m.monat)).join(", ")} ${e.offeneVormonate.length === 1 ? "ist" : "sind"} abgegeben, aber nicht für alle festgeschrieben. Danach steht er im nächsten Nachweis.`,
        ]
      : []),
    ...alle
      .filter((a) => a.sv.einmalig?.vorjahr)
      .map(
        (a) =>
          `${nameVon(a)}: Beiträge aus einer Einmalzahlung, die nach der Märzklausel zum Dezember ${a.sv.einmalig!.vorjahr} gehört (§ 23a Abs. 4 SGB IV), stehen hier, bei der Kasse vom Dezember.`,
      ),
    ...(unterschied < 0
      ? [
          "Das Guthaben aus den Vormonaten ist abgezogen. Die Kasse nimmt eine Verrechnung nur in den Fristen der Gemeinsamen Grundsätze an; bei einem alten oder hohen Guthaben frag vorher dort nach.",
        ]
      : []),
    ...[...new Map(alle.map((a) => [a.person.personalnummer, a.person])).values()].flatMap(schluesselHinweise),
  ];
}

/** Beitragsnachweis eines Monats für eine Einzugsstelle, Abschnitt für Abschnitt wie im Formular */
export function beitragsnachweis(e: BeitragsnachweisEingabe): Beitragsnachweis {
  const minijob = e.einzugsstelle.art === "minijob-zentrale";
  const alle = [...e.abrechnungen, ...(e.geschaetzt ?? [])];
  const vormonate = e.vormonate ?? {};
  const zeilen = zeilenVon(e.einzugsstelle, alle);
  // Eine Zeile, die es nur in den Vormonaten gab, etwa für ein freiwilliges Mitglied, steht mit ihrem Unterschied dabei
  const nurVormonate = Object.keys(vormonate)
    .filter((name) => !zeilen.some((z) => z.name === name))
    .map((name) => beitragsfeld(undefined, name, 0));
  const felder = [...zeilen, ...nurVormonate].map((z) => {
    const rest = vormonate[z.name] ?? 0;
    const hinweis = [z.hinweis, rest === 0 ? undefined : `darin ${betragText(rest)} aus Vormonaten`].filter(Boolean).join("; ");
    return alsFeld({ ...z, betrag: z.betrag + rest, hinweis: hinweis || undefined });
  });
  const unterschied = Object.values(vormonate).reduce((s, n) => s + n, 0);
  const gesamt = summeVon(alle, (x) => x.sv.arbeitnehmer + x.sv.arbeitgeber) + unterschied;
  const { erster, letzter } = monatsgrenzen(e.jahr, e.monat);
  const pauschsteuer = summeVon(alle, (x) => x.sv.pauschsteuer) > 0;
  const kopf: Feld[] = [
    {
      name: "Betriebsnummer der Einzugsstelle",
      wert: e.einzugsstelle.betriebsnummer,
      hinweis: e.einzugsstelle.name,
      ...(e.einzugsstelle.betriebsnummer ? {} : { fehlt: true }),
    },
    { name: "Zeitraum von", wert: datumText(erster) },
    { name: "Zeitraum bis", wert: datumText(letzter) },
    { name: "Dauer-Beitragsnachweis", wert: "nein", hinweis: "Haben weist jeden Monat einzeln nach" },
    ...(minijob && pauschsteuer
      ? [
          {
            name: "Steuernummer des Arbeitgebers",
            wert: e.steuernummer,
            ...(e.steuernummer ? {} : { fehlt: true }),
            hinweis: "Gehört bei der Pauschsteuer für Minijobs in den Nachweis (§ 28f Abs. 3 Satz 4 SGB IV)",
          },
        ]
      : []),
  ];
  return {
    gegenstand: beitragsnachweisGegenstand(e.jahr, e.monat, e.einzugsstelle.betriebsnummer),
    jahr: e.jahr,
    monat: e.monat,
    einzugsstelle: e.einzugsstelle,
    formular: minijob ? "Beitragsnachweis › Beitragsnachweis geringfügig Beschäftigte" : "Beitragsnachweis › Beitragsnachweis (Allgemein, Knappschaft, See)",
    abschnitte: [
      { titel: "Kopf", felder: kopf },
      { titel: ABSCHNITT_BEITRAEGE, felder },
      { titel: "Summe", felder: [{ name: "Gesamtsumme", wert: betragText(gesamt) }] },
    ],
    summe: gesamt,
    unterschied,
    geschaetzt: (e.geschaetzt?.length ?? 0) > 0,
    personen: [...new Set(alle.map(nameVon))],
    termine: beitragstermine(e.jahr, e.monat),
    hinweise: nachweisHinweise(e, unterschied),
  };
}
