import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import type { Cents } from "../money.ts";
import {
  type DeuevMeldung,
  empfaengerAbschnitt,
  feld,
  fertig,
  FORMULAR,
  meldesachverhalt,
  type MeldungenEingabe,
  meldungGegenstand,
  nameVon,
  personAbschnitt,
  pflicht,
  vollerEuro,
} from "./abschnitte.ts";
import { abmeldungFrist } from "./termine.ts";
import { type Abschnitt, datumText, type SvAbrechnung } from "./typen.ts";
import { UV_TRAEGER } from "./uv-traeger.ts";
import { nachGewicht, uvAnteile, type UvMonat, type UvSumme, type UvTarifstelle, uvVerteilung, type UvVerteilung, type UvZuordnung } from "./uv-verteilung.ts";
import { personAm, zeitraeume } from "./zeitraeume.ts";

/* Jahresmeldung zur Unfallversicherung (Grund 92, § 28a Abs. 2a SGB IV) */

/** Warum der Lohnnachweis vor dem Jahresende kommt (DGUV, Verfahrensbeschreibung 2.4, Anlage 1) */
export const UV_ENDE = {
  UV03: "Wechsel zu einem anderen Unfallversicherungsträger",
  UV05: "Betrieb eingestellt oder übergeben",
  UV06: "Wechsel des Lohnprogramms oder der abrechnenden Stelle",
  UV07: "alle Beschäftigungen beendet, der Betrieb läuft weiter",
  UV08: "Insolvenz eröffnet oder mangels Masse abgewiesen",
} as const;

export interface UvEnde {
  grund: keyof typeof UV_ENDE;
  /** Letzter Tag, der hier noch zählt; bei der Insolvenz der Tag vor dem Beschluss */
  letzterTag: string;
}

/** Zeit eines Jahres mit eigenem Lohnnachweis und eigenen Jahresmeldungen */
export interface UvTeil {
  jahr: number;
  /** Erster und letzter Tag, der hier zählt */
  von: string;
  bis: string;
  unternehmensnummer: string;
  ende: UvEnde | null;
  /** Vor und nach einer Insolvenz, nach der der Betrieb weiterläuft; sonst das ganze Jahr */
  insolvenz?: "davor" | "danach";
  /** Grund eines Nachweises, der nicht mehr gilt, weil es danach wieder Lohn gibt */
  ueberholt: UvEnde["grund"] | null;
}

export const ganzesJahr = (jahr: number, unternehmensnummer: string): UvTeil => ({
  jahr,
  von: `${jahr}-01-01`,
  bis: `${jahr}-12-31`,
  unternehmensnummer,
  ende: null,
  ueberholt: null,
});

export interface UvAngaben {
  /** Betriebsnummer des Unfallversicherungsträgers */
  betriebsnummer: string;
  unternehmensnummer: string;
  tarifstellen: readonly UvTarifstelle[];
  /** Höchstes Entgelt je Person im Jahr; null, wenn es nicht feststeht */
  hoechstbetrag: (jahr: number) => Cents | null;
  /** Mit einem vorzeitigen Ende im Jahr */
  teile?: (jahr: number) => readonly UvTeil[];
}

export const uvTeileVon = (uv: UvAngaben, jahr: number): readonly UvTeil[] => uv.teile?.(jahr) ?? [ganzesJahr(jahr, uv.unternehmensnummer)];

export interface WeitereEingabe extends MeldungenEingabe {
  uv: UvAngaben;
  uvZuordnungen: readonly UvZuordnung[];
  /** Arbeitsstunden eines hier abgerechneten Monats in Hundertsteln; null, wenn sie nicht feststehen */
  stunden: (jahr: number, monat: number) => number | null;
  /** Aufgezeichnete Arbeitsstunden des Jahres in Hundertsteln; gehen vor den gerechneten */
  stundenJahr?: (jahr: number) => number | null;
}

export interface UvStand {
  /** null, solange die Aufteilung auf Gefahrtarifstellen fehlt */
  verteilung: UvVerteilung | null;
  /** Das ganze Jahr ohne Aufteilung */
  gesamt: UvSumme[];
  /** Monate ohne festgeschriebene Abrechnung */
  offen: number[];
  /** Letzter Monat des bisherigen Programms, 0 ohne */
  vorgetragenBis: number;
  /** Eine Insolvenz mitten im Monat teilt dessen Entgelt */
  geteilt: boolean;
}

const OHNE_STELLE: UvTarifstelle = { id: "", nummer: "", name: "", abJahr: 0, bisJahr: null };

const monatVon = (tag: string) => Number(tag.slice(5, 7));

/** Abrechnungen eines Teils: nach dem Monat, bei wem die Beschäftigung vor der Insolvenz endete, ganz im ersten */
function imTeil({ insolvenz, von, bis }: UvTeil, { eintritt, austritt }: { eintritt: string; austritt: string | null }) {
  if (insolvenz === "davor") return (monat: number) => (austritt !== null && austritt <= bis) || (monat <= monatVon(bis) && eintritt <= bis);
  if (insolvenz === "danach") return (monat: number) => (austritt === null || austritt >= von) && monat >= monatVon(von);
  return () => true;
}

/** Aufgezeichnete Stunden des Jahres, bei zwei Teilen im Verhältnis der gerechneten, sonst des Entgelts */
function aufgezeichnet(e: WeitereEingabe, teil: UvTeil, hier: readonly SvAbrechnung[], dort: readonly SvAbrechnung[]): number | null {
  const stunden = e.stundenJahr?.(teil.jahr) ?? null;
  if (stunden === null || dort.length === 0) return stunden;
  const gerechnet = (a: SvAbrechnung) => e.stunden(teil.jahr, a.monat);
  const nachStunden = [...hier, ...dort].every((a) => gerechnet(a) !== null);
  const gewicht = (liste: readonly SvAbrechnung[]) => liste.reduce((s, a) => s + (nachStunden ? gerechnet(a)! : a.svBrutto), 0);
  return teil.insolvenz === "danach" ? nachGewicht(stunden, [gewicht(dort), gewicht(hier)])[1]! : nachGewicht(stunden, [gewicht(hier), gewicht(dort)])[0]!;
}

/** Entgelt und Stunden einer Person im Teil des Jahres; null, wenn sie hier nichts Versichertes abgerechnet hat */
export function uvStand(e: WeitereEingabe, teil: UvTeil): UvStand | null {
  const { jahr, von, bis } = teil;
  const { eintritt, austritt } = e.person.lohn;
  const gehoert = imTeil(teil, e.person.lohn);
  const versichert = e.abrechnungen.filter((a) => a.jahr === jahr && a.person.lohn.art !== "ggf");
  const abrechnungen = versichert.filter((a) => gehoert(a.monat));
  if (abrechnungen.length === 0) return null;
  const dort = versichert.filter((a) => !abrechnungen.includes(a));
  const vortrag = e.vortrag?.(jahr) ?? null;
  const vorgetragenBis = vortrag !== null && vortrag.uvEntgelt !== null ? vortrag.bisMonat : 0;
  const offen = zeitraeume(e, bis).flatMap((z) =>
    Array.from({ length: monatVon(bis) }, (_, i) => i + 1).filter((m) => {
      const g = monatsgrenzen(jahr, m);
      return (
        m > vorgetragenBis &&
        g.letzter >= von &&
        z.von <= g.letzter &&
        (z.bis === null || z.bis >= g.erster) &&
        !versichert.some((a) => a.monat === m) &&
        !e.ruht?.(jahr, m)
      );
    }),
  );
  const monat = (a: SvAbrechnung): UvMonat => ({ monat: a.monat, entgelt: a.svBrutto + (a.zuschlaegeFrei ?? 0), stunden: e.stunden(jahr, a.monat) });
  // Entgelt aus der Zeit vor der Insolvenz zählt nur noch für den Höchstbetrag
  const davor = teil.insolvenz === "danach" ? dort.map((a) => ({ ...monat(a), vortrag: true as const })) : [];
  const monate: UvMonat[] = [
    ...(vortrag && vorgetragenBis > 0 ? [{ monat: vorgetragenBis, entgelt: vortrag.uvEntgelt ?? 0, stunden: vortrag.uvStunden, vortrag: true as const }] : []),
    ...davor,
    ...abrechnungen.map(monat),
  ];
  const anteile = (m: number) => uvAnteile(e.uv.tarifstellen, e.uvZuordnungen, jahr, m);
  const verteilen = (stellen: readonly UvTarifstelle[], je: typeof anteile): UvVerteilung | null => {
    const v = uvVerteilung(monate, e.uv.hoechstbetrag(jahr), stellen, je, aufgezeichnet(e, teil, abrechnungen, dort));
    return v && teil.insolvenz === "danach" ? { ...v, jahr: v.eigene } : v;
  };
  const schnitt = teil.insolvenz === "davor" ? bis : teil.insolvenz === "danach" ? addDays(von, -1) : null;
  return {
    verteilung: verteilen(e.uv.tarifstellen, anteile),
    gesamt: verteilen([OHNE_STELLE], () => [{ tarifstelle: OHNE_STELLE.id, anteil: 10_000 }])?.jahr ?? [],
    offen: [...new Set(offen)],
    vorgetragenBis: teil.insolvenz === "danach" ? 0 : vorgetragenBis,
    geteilt:
      schnitt !== null &&
      schnitt !== monatsgrenzen(jahr, monatVon(schnitt)).letzter &&
      eintritt <= schnitt &&
      (austritt === null || austritt > schnitt) &&
      abrechnungen.some((a) => a.monat === monatVon(schnitt)),
  };
}

const stundenText = (hundertstel: number) => String(Math.round(hundertstel / 100));
const EINSTELLUNG = "fehlt unter Einstellungen › Lohn";
const TARIFSTELLE_FEHLT = "fehlt unter Lohn › Unfallversicherung";

export const uvBezeichnung = (t: Pick<UvTarifstelle, "nummer" | "name">): string => `${t.nummer}${t.name ? ` ${t.name}` : ""}`;

/** Die alte Nummer steht in den Einstellungen, die nach der Insolvenz bei deren Eintrag */
export const nummerFehlt = (uv: UvAngaben): string =>
  uv.unternehmensnummer ? "neu nach der Insolvenz; fehlt unter Lohn › Beenden oder umziehen" : EINSTELLUNG;

const traegerFelder = (uv: UvAngaben, teil: UvTeil) => [
  pflicht("Betriebsnummer des Unfallversicherungsträgers", uv.betriebsnummer, EINSTELLUNG),
  pflicht("Unternehmensnummer", teil.unternehmensnummer, nummerFehlt(uv)),
];

function uvAbschnitte(e: WeitereEingabe, teil: UvTeil, { verteilung, gesamt, offen, geteilt }: UvStand): Abschnitt[] {
  if (UV_TRAEGER[e.uv.betriebsnummer]?.ohneLohnnachweis === "landwirtschaft") {
    return [
      {
        titel: "Unfallversicherung",
        felder: [
          feld("Betriebsnummer des Unfallversicherungsträgers", e.uv.betriebsnummer),
          feld("Grund für die Besonderheiten der UV-Daten", "A08", {
            hinweis: "landwirtschaftliche Berufsgenossenschaft: weder Unternehmensnummer noch Tarifstelle (§ 28a Abs. 2a Satz 3 SGB IV)",
          }),
          feld("Beitragspflichtiges Entgelt zur Unfallversicherung in Euro", "0"),
        ],
      },
    ];
  }
  const werte = (s: UvSumme) => [
    pflicht("Gefahrtarifstelle", s.tarifstelle.nummer, TARIFSTELLE_FEHLT),
    offen.length > 0 || geteilt
      ? pflicht("Beitragspflichtiges Entgelt zur Unfallversicherung in Euro", "", "siehe Hinweise")
      : feld("Beitragspflichtiges Entgelt zur Unfallversicherung in Euro", vollerEuro(s.entgelt), { hinweis: "volle Euro" }),
    s.stunden === null
      ? pflicht("Arbeitsstunden", "", "Die Arbeitszeit je Wochentag fehlt in den Stammdaten, oder die Stunden aus dem bisherigen Programm")
      : feld("Arbeitsstunden", stundenText(s.stunden), {
          hinweis: "geleistete Stunden: aus der vereinbarten Arbeitszeit ohne Feiertage und Urlaub oder aus deinen Aufzeichnungen",
        }),
  ];
  const [erste, ...weitere] = verteilung?.jahr ?? gesamt;
  return [
    { titel: "Unfallversicherung", felder: [...traegerFelder(e.uv, teil), ...werte(erste!)] },
    ...weitere.map((s) => ({ titel: `Unfallversicherung, Tarifstelle ${uvBezeichnung(s.tarifstelle)}`, felder: werte(s) })),
  ];
}

export const uvFrist = (e: Pick<MeldungenEingabe, "zahltage">, jahr: number, ende: UvEnde | null): string =>
  // § 28a Abs. 2a Satz 1 und 4, § 99 Abs. 1 und 4 SGB IV
  ende ? abmeldungFrist(ende.letzterTag, e.zahltage) : `${jahr + 1}-02-16`;

export const uvAnlass = (jahr: number, ende: UvEnde | null): string => ende?.letzterTag ?? `${jahr}-12-31`;

export const monatText = (jahr: number) => (m: number) => `${String(m).padStart(2, "0")}/${jahr}`;

/** Das Ende, das auch die Meldungen je Person vorzieht; der Wechsel des Programms und des Trägers gehört nicht dazu */
const endeDerPersonen = (ende: UvEnde | null) => (ende && ["UV05", "UV07", "UV08"].includes(ende.grund) ? ende : null);

/** Unterscheidet die Meldungen vor und nach einer Insolvenz */
export const teilKennung = (teil: UvTeil): string => (teil.insolvenz === "danach" ? `${teil.jahr}:neu` : String(teil.jahr));
export const teilText = (teil: UvTeil): string =>
  teil.insolvenz === "davor" ? `, bis ${datumText(teil.bis)}` : teil.insolvenz === "danach" ? `, ab ${datumText(teil.von)}` : "";

export const GETEILT =
  "Die Insolvenz liegt mitten im Monat. Teil das Entgelt dieses Monats selbst auf, oder lass es von deiner Berufsgenossenschaft aufteilen.";

export function uvMeldungen(e: WeitereEingabe): DeuevMeldung[] {
  const jahre = [...new Set(e.abrechnungen.map((a) => a.jahr))];
  return jahre
    .flatMap((jahr) => uvTeileVon(e.uv, jahr))
    .flatMap((teil) => {
      const { jahr } = teil;
      const stand = uvStand(e, teil);
      if (!stand) return [];
      const ende = endeDerPersonen(teil.ende);
      const { erster } = monatsgrenzen(jahr, 1);
      const { letzter } = monatsgrenzen(jahr, 12);
      const p = personAm(e, e.person.lohn.austritt && e.person.lohn.austritt < letzter ? e.person.lohn.austritt : letzter);
      const { vorgetragenBis, offen, geteilt } = stand;
      return [
        fertig(
          {
            gegenstand: meldungGegenstand("uv", e.employeeId, teilKennung(teil)),
            art: "uv",
            grund: "92",
            titel: `UV-Jahresmeldung ${jahr} ${nameVon(p)}${teilText(teil)}`,
            formular: FORMULAR["92"],
            anlass: uvAnlass(jahr, ende),
            frist: uvFrist(e, jahr, ende),
            abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt("92", p, erster, letzter), ...uvAbschnitte(e, teil, stand)],
          },
          [
            "Der Zeitraum ist immer das ganze Kalenderjahr, auch bei Eintritt oder Austritt im Jahr. Schließt der Betrieb oder endet die letzte Beschäftigung, ist die Meldung schon mit der nächsten Abrechnung fällig.",
            ...(teil.insolvenz
              ? ["Vor und nach der Insolvenz gelten zwei Unternehmensnummern: Gib je Nummer eine UV-Jahresmeldung mit dem Entgelt aus dieser Zeit ab."]
              : []),
            ...(geteilt ? [GETEILT] : []),
            ...(vorgetragenBis > 0 ? [`Mit den Werten des bisherigen Programms bis ${monatText(jahr)(vorgetragenBis)}.`] : []),
            ...(offen.length > 0 ? [`Ohne festgeschriebene Abrechnung: ${offen.map(monatText(jahr)).join(", ")}.`] : []),
            ...(e.uv.hoechstbetrag(jahr) === null
              ? ["Ein Höchstentgelt deiner Berufsgenossenschaft ist nicht hinterlegt; das Entgelt steht ungekürzt da."]
              : []),
          ],
        ),
      ];
    });
}
