import type { AbwesenheitAngaben } from "../abwesenheit/index.ts";
import { anteiligesGehalt, type TeilmonatMethode } from "../lohnabrechnung/index.ts";
import { ohneFiktives } from "../kurzarbeit/fiktiv.ts";
import { type BasisPoints, type Cents, formatHundredths } from "../money.ts";
import { svBeschaeftigtJahr, type SvBeitraege } from "../sozialversicherung/index.ts";
import { feld, pflicht } from "../sv-meldeportal/abschnitte.ts";
import { type Abschnitt, betragText, datumText, type Feld } from "../sv-meldeportal/typen.ts";

/*
 * Erstattung nach dem Aufwendungsausgleichsgesetz (AAG): Die Krankenkasse zahlt einen Teil der Lohnfortzahlung bei Krankheit
 * (U1, höchstens 80 %, § 1 Abs. 1) und alles bei Mutterschaft (U2, § 1 Abs. 2). Gerechnet nach den Grundsätzlichen Hinweisen des
 * GKV-Spitzenverbandes vom 19.11.2019, die Felder nach den Grundsätzen für das Antragsverfahren, Anlage 1 (ab 1.1.2022).
 * Der Antrag geht nur elektronisch (§ 2 Abs. 3 AAG); OpenBuch übermittelt nichts, die Werte trägt man im SV-Meldeportal ein.
 */

export const ERSTATTUNG_ARTEN = {
  krank: { umlage: "u1", titel: "Lohnfortzahlung bei Krankheit", formular: "Erstattungsanträge (AAG) › Arbeitsunfähigkeit" },
  beschaeftigungsverbot: { umlage: "u2", titel: "Lohn im Beschäftigungsverbot", formular: "Erstattungsanträge (AAG) › Beschäftigungsverbot" },
  mutterschutz: { umlage: "u2", titel: "Zuschuss zum Mutterschaftsgeld", formular: "Erstattungsanträge (AAG) › Mutterschaft" },
} as const satisfies Record<string, { umlage: "u1" | "u2"; titel: string; formular: string }>;
export type ErstattungArt = keyof typeof ERSTATTUNG_ARTEN;

/** Ob die Kasse die Arbeitgeberanteile mit erstattet: gar nicht (abgegolten), die tatsächlichen oder einen festen Satz vom Lohn */
export const ARBEITGEBERANTEIL = {
  ohne: "Nicht extra (im Satz enthalten)",
  tatsaechlich: "Tatsächliche Beiträge",
  pauschal: "Fester Satz vom Lohn",
} as const;
export type ArbeitgeberanteilRegel = keyof typeof ARBEITGEBERANTEIL;

/** Höchstsatz im U1-Verfahren (§ 1 Abs. 1 AAG); im U2-Verfahren ist es immer alles */
export const U1_HOECHSTSATZ: BasisPoints = 80_00;

/** Für 2025 rechnet OpenBuch nur Minijobs; die Grenze steht deshalb hier (§ 4 Abs. 1 Nr. 1 SVBezGrV 2025, BGBl. 2024 I Nr. 365) */
const RV_GRENZE_2025: Cents = 8050_00;

/** Beitragsbemessungsgrenze der allgemeinen Rentenversicherung für die Versicherungstage eines Monats; null, wenn sie nicht hinterlegt ist */
export function rvGrenze(jahr: number, svTage: number): Cents | null {
  const monat = svBeschaeftigtJahr(jahr)?.werte.bbgRvAv ?? (jahr === 2025 ? RV_GRENZE_2025 : null);
  return monat === null ? null : Math.round((monat * svTage) / 30);
}

/** Teil eines Betrags nach dem Verhältnis `teil` zu `ganzes` */
export const nachVerhaeltnis = (betrag: Cents, teil: number, ganzes: number): Cents => (ganzes === 0 ? 0 : Math.round((betrag * teil) / ganzes));

/** Arbeitgeberanteile des Monats aus dem laufenden Lohn, mit den Zuschüssen zur privaten Versicherung und zum Versorgungswerk; ohne Umlagen und Pauschsteuer (Abschnitt 1.6.9) */
export function laufenderArbeitgeberanteil(gesamt: SvBeitraege): Cents {
  const sv = ohneFiktives(gesamt);
  const { bemessung: b, einmalig: x } = sv;
  const ohneEinmal = (ag: Cents, basis: Cents, einmal: Cents) => (einmal > 0 ? nachVerhaeltnis(ag, basis - einmal, basis) : ag);
  const [kvPv, rvAv] = [x?.kvPv ?? 0, x?.rvAv ?? 0];
  return (
    ohneEinmal(sv.kv.ag + sv.kvZusatz.ag, b.kvPv, kvPv) +
    ohneEinmal(sv.pv.ag, b.kvPv, kvPv) +
    ohneEinmal(sv.rv.ag + sv.av.ag + (sv.zuschuss?.rv ?? 0), b.rvAv, rvAv) +
    (sv.zuschuss ? sv.zuschuss.kv + sv.zuschuss.pv : 0)
  );
}

export interface ErstattungEingabe {
  art: ErstattungArt;
  /** Fortgezahltes laufendes Brutto der Zeit oder der Zuschuss zum Mutterschaftsgeld */
  fortgezahlt: Cents;
  /** Laufendes beitragspflichtiges Brutto des ganzen Monats, darin das fortgezahlte */
  monatslohn: Cents;
  /** `rvGrenze` des Monats */
  grenze: Cents | null;
  /** Die Kasse erstattet im U1-Verfahren nur bis zu dieser Grenze; das gilt nur, wenn es in ihrer Satzung steht (Abschnitte 1.6.2 und 3.2.2) */
  begrenzt: boolean;
  /** `laufenderArbeitgeberanteil` des Monats */
  arbeitgeberanteil: Cents;
  regel: ArbeitgeberanteilRegel;
  pauschalsatz: BasisPoints;
  satz: BasisPoints;
}

export interface Erstattung {
  /** Lohn, von dem die Kasse ausgeht; mit Grenze anteilig nach dem Lohn des Monats (Abschnitt 1.6.4) */
  beruecksichtigt: Cents;
  arbeitgeberanteil: Cents;
  betrag: Cents;
}

export function erstattung(e: ErstattungEingabe): Erstattung {
  if (e.art === "mutterschutz") return { beruecksichtigt: e.fortgezahlt, arbeitgeberanteil: 0, betrag: e.fortgezahlt };
  const grenze = e.art === "krank" && e.begrenzt ? e.grenze : null;
  const beruecksichtigt = grenze !== null && e.monatslohn > grenze ? nachVerhaeltnis(e.fortgezahlt, grenze, e.monatslohn) : e.fortgezahlt;
  const arbeitgeberanteil = {
    ohne: 0,
    tatsaechlich: nachVerhaeltnis(e.arbeitgeberanteil, e.fortgezahlt, e.monatslohn),
    pauschal: nachVerhaeltnis(beruecksichtigt, e.pauschalsatz, 100_00),
  }[e.regel];
  return { beruecksichtigt, arbeitgeberanteil, betrag: nachVerhaeltnis(beruecksichtigt + arbeitgeberanteil, e.satz, 100_00) };
}

/** Womit gerechnet wird; die Kasse legt es in ihrer Satzung fest */
export type ErstattungVorgabe = Pick<ErstattungEingabe, "regel" | "pauschalsatz" | "satz" | "begrenzt">;
/** Was aus der Abrechnung des Monats kommt */
export interface ErstattungMonat {
  art: ErstattungArt;
  monatslohn: Cents;
  grenze: Cents | null;
  arbeitgeberanteilMonat: Cents;
}

export const erstattungRechnen = (m: ErstattungMonat, fortgezahlt: Cents, vorgabe: ErstattungVorgabe): Erstattung =>
  erstattung({
    art: m.art,
    fortgezahlt,
    monatslohn: Math.max(m.monatslohn, fortgezahlt),
    grenze: m.grenze,
    arbeitgeberanteil: m.arbeitgeberanteilMonat,
    ...vorgabe,
  });

/** Teil des Monatslohns, der auf die Zeit entfällt, nach der Methode des Betriebs (Abschnitt 1.6.2) */
export const lohnDerZeit = (
  monatslohn: Cents,
  zeit: { von: string; bis: string },
  { methode, arbeitszeit }: { methode: TeilmonatMethode; arbeitszeit: readonly number[] },
): Cents | null => anteiligesGehalt(monatslohn, { lohnzeiten: [zeit] }, Number(zeit.von.slice(0, 4)), Number(zeit.von.slice(5, 7)), methode, arbeitszeit);

/** Was außer den Beträgen im Antrag steht */
export interface ErstattungBlatt extends Erstattung {
  art: ErstattungArt;
  von: string;
  bis: string;
  angaben: AbwesenheitAngaben;
  /** Beginn der Abwesenheit und letzter Arbeitstag davor */
  beginn: string;
  ende: string | null;
  letzterArbeitstag: string | null;
  fortgezahlt: Cents;
  monatslohn: Cents;
  satz: BasisPoints;
  /** Stundenlohn; null beim festen Monatslohn */
  stundenlohn: Cents | null;
  /** Ausgefallene Zeit in Hundertsteln und worin sie zählt */
  ausfall: { menge: number; einheit: "Kalendertage" | "Arbeitstage" | "Arbeitsstunden" } | null;
  /** Vereinbarte Stunden in der Woche und je Arbeitstag, in Hundertsteln */
  wochenstunden: number;
  tagesstunden: number;
  /** Nur Mutterschutz: Durchschnitt der letzten drei Monate */
  zuschuss: { brutto: Cents; netto: Cents; nettoJeTag: Cents; weitere: Cents } | null;
  iban: string;
}

/** Was im Antrag feststeht, bevor Lohn und Satz geprüft sind */
export type ErstattungBasis = Omit<ErstattungBlatt, keyof Erstattung | "fortgezahlt" | "satz">;

const prozent = (satz: BasisPoints) => `${formatHundredths(satz)} %`;
const jaNein = (ja: boolean) => (ja ? "ja" : "nein");
const VERBOT = { aerztlich: "ärztliches Attest", betrieblich: "generelles Verbot" };

function krankFelder(b: ErstattungBlatt): Feld[] {
  const { ursache } = b.angaben;
  return [
    feld("Arbeitsunfähig seit", datumText(b.beginn)),
    feld("Letzter Arbeitstag", b.letzterArbeitstag ? datumText(b.letzterArbeitstag) : "", { hinweis: "Prüfe den Tag mit dem Dienstplan" }),
    feld("Am ersten Tag noch gearbeitet", "nein", { hinweis: "Trägst du Krankheit erst ab dem ersten vollen Fehltag ein, stimmt das" }),
    feld("Ursache", ursache === "arbeitsunfall" ? "Arbeitsunfall oder Berufskrankheit" : ursache === "dritte" ? "Schädigung durch Dritte" : "keine besondere"),
    feld("Abtretung nach § 5 AAG", jaNein(ursache === "dritte"), ursache === "dritte" ? { hinweis: "Dein Anspruch gegen den Dritten geht an die Kasse" } : {}),
    feld("Art des Entgelts", b.stundenlohn === null ? "monatliches Bruttoarbeitsentgelt" : "Stundenlohn"),
    feld("Entgelt", betragText(b.stundenlohn ?? b.monatslohn)),
    ...(b.ausfall
      ? [feld("Ausgefallene Zeit", betragText(b.ausfall.menge)), feld("Einheit", b.ausfall.einheit)]
      : [feld("Ausgefallene Zeit", "", { hinweis: "Kalendertage, Arbeitstage oder Stunden, nach denen du den Lohn gerechnet hast" })]),
    pflicht("Arbeitszeit in der Woche", b.wochenstunden > 0 ? betragText(b.wochenstunden) : ""),
    pflicht("Arbeitszeit am Tag", b.tagesstunden > 0 ? betragText(b.tagesstunden) : ""),
  ];
}

const verbotFelder = ({ angaben: a }: ErstattungBlatt): Feld[] => [
  feld("Art des Verbots", a.verbot ? `${a.teilweise ? "teilweise, " : ""}${VERBOT[a.verbot]}` : "", {
    ...(a.verbot ? {} : { hinweis: "Fehlt an der Abwesenheit: ärztliches Attest (§ 16 MuSchG) oder Gefährdung am Arbeitsplatz (§ 13 MuSchG)" }),
  }),
  pflicht("Voraussichtlicher oder tatsächlicher Tag der Entbindung", a.geburt || a.termin ? datumText(a.geburt ?? a.termin!) : "", "fehlt an der Abwesenheit"),
];

const zuschussFelder = ({ angaben: a, ende, beginn, zuschuss: z }: ErstattungBlatt): Feld[] => [
  feld("Schutzfrist vom", datumText(beginn)),
  pflicht("Schutzfrist bis", ende ? datumText(ende) : "", "fehlt an der Abwesenheit"),
  pflicht("Voraussichtlicher oder tatsächlicher Tag der Entbindung", a.geburt || a.termin ? datumText(a.geburt ?? a.termin!) : "", "fehlt an der Abwesenheit"),
  ...(z
    ? [
        feld("Brutto monatlich", betragText(z.brutto), { hinweis: "Durchschnitt der letzten drei Monate" }),
        feld("Netto monatlich", betragText(z.netto)),
        feld("Netto je Kalendertag", betragText(z.nettoJeTag)),
        ...(z.weitere > 0 ? [feld("Netto je Kalendertag aus anderer Beschäftigung", betragText(z.weitere))] : []),
      ]
    : []),
];

/** Werte für den Antrag, in der Reihenfolge der Datenbausteine DBAU, DBBT und DBZU */
export function erstattungAbschnitte(b: ErstattungBlatt): Abschnitt[] {
  const mutterschutz = b.art === "mutterschutz";
  const eigene = { krank: krankFelder, beschaeftigungsverbot: verbotFelder, mutterschutz: zuschussFelder }[b.art](b);
  return [
    {
      titel: "Antrag",
      felder: [feld("Erstattungszeitraum vom", datumText(b.von)), feld("Erstattungszeitraum bis", datumText(b.bis)), ...eigene],
    },
    {
      titel: "Beträge",
      felder: [
        feld(mutterschutz ? "Zuschuss zum Mutterschaftsgeld" : "Fortgezahltes Bruttoarbeitsentgelt", betragText(b.fortgezahlt)),
        ...(mutterschutz
          ? []
          : [
              feld("Fortgezahlte Arbeitgeberanteile", betragText(b.arbeitgeberanteil)),
              feld("SV-pflichtiges Arbeitsentgelt im Monat", betragText(b.monatslohn)),
              feld("Erstattungssatz", prozent(b.satz)),
              feld("Erstattungsbetrag", betragText(b.betrag)),
            ]),
      ],
    },
    {
      titel: "Auszahlung",
      felder: [
        feld("Art", "Überweisung", { hinweis: "Oder Verrechnung mit den Beiträgen, wenn du das willst" }),
        pflicht("IBAN", b.iban, "fehlt in den Firmendaten"),
      ],
    },
  ];
}
