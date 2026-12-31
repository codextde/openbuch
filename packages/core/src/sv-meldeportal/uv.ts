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
import type { Abschnitt } from "./typen.ts";
import { UV_TRAEGER } from "./uv-traeger.ts";
import { uvAnteile, type UvMonat, type UvSumme, type UvTarifstelle, uvVerteilung, type UvVerteilung, type UvZuordnung } from "./uv-verteilung.ts";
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

export interface UvAngaben {
  /** Betriebsnummer des Unfallversicherungsträgers */
  betriebsnummer: string;
  unternehmensnummer: string;
  tarifstellen: readonly UvTarifstelle[];
  /** Höchstes Entgelt je Person im Jahr; null, wenn es nicht feststeht */
  hoechstbetrag: (jahr: number) => Cents | null;
  /** Vorzeitiges Ende im Jahr */
  ende?: (jahr: number) => UvEnde | null;
}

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
}

const OHNE_STELLE: UvTarifstelle = { id: "", nummer: "", name: "", abJahr: 0, bisJahr: null };

/** Entgelt und Stunden einer Person im Jahr; null, wenn sie hier nichts Versichertes abgerechnet hat */
export function uvStand(e: WeitereEingabe, jahr: number): UvStand | null {
  const ende = e.uv.ende?.(jahr)?.letzterTag ?? `${jahr}-12-31`;
  const letzterMonat = Number(ende.slice(5, 7));
  const abrechnungen = e.abrechnungen.filter((a) => a.jahr === jahr && a.monat <= letzterMonat && a.person.lohn.art !== "ggf");
  if (abrechnungen.length === 0) return null;
  const vortrag = e.vortrag?.(jahr) ?? null;
  const vorgetragenBis = vortrag !== null && vortrag.uvEntgelt !== null ? vortrag.bisMonat : 0;
  const offen = zeitraeume(e, ende).flatMap((z) =>
    Array.from({ length: letzterMonat }, (_, i) => i + 1).filter((m) => {
      const g = monatsgrenzen(jahr, m);
      return (
        m > vorgetragenBis && z.von <= g.letzter && (z.bis === null || z.bis >= g.erster) && !abrechnungen.some((a) => a.monat === m) && !e.ruht?.(jahr, m)
      );
    }),
  );
  const monate: UvMonat[] = [
    ...(vortrag && vorgetragenBis > 0 ? [{ monat: vorgetragenBis, entgelt: vortrag.uvEntgelt ?? 0, stunden: vortrag.uvStunden, vortrag: true as const }] : []),
    ...abrechnungen.map((a) => ({ monat: a.monat, entgelt: a.svBrutto + (a.zuschlaegeFrei ?? 0), stunden: e.stunden(jahr, a.monat) })),
  ];
  const anteile = (monat: number) => uvAnteile(e.uv.tarifstellen, e.uvZuordnungen, jahr, monat);
  const verteilen = (stellen: readonly UvTarifstelle[], je: typeof anteile) =>
    uvVerteilung(monate, e.uv.hoechstbetrag(jahr), stellen, je, e.stundenJahr?.(jahr) ?? null);
  return {
    verteilung: verteilen(e.uv.tarifstellen, anteile),
    gesamt: verteilen([OHNE_STELLE], () => [{ tarifstelle: OHNE_STELLE.id, anteil: 10_000 }])?.jahr ?? [],
    offen: [...new Set(offen)],
    vorgetragenBis,
  };
}

const stundenText = (hundertstel: number) => String(Math.round(hundertstel / 100));
const EINSTELLUNG = "fehlt unter Einstellungen › Lohn";
const TARIFSTELLE_FEHLT = "fehlt unter Lohn › Unfallversicherung";

export const uvBezeichnung = (t: Pick<UvTarifstelle, "nummer" | "name">): string => `${t.nummer}${t.name ? ` ${t.name}` : ""}`;

const traegerFelder = (uv: UvAngaben) => [
  pflicht("Betriebsnummer des Unfallversicherungsträgers", uv.betriebsnummer, EINSTELLUNG),
  pflicht("Unternehmensnummer", uv.unternehmensnummer, EINSTELLUNG),
];

function uvAbschnitte(e: WeitereEingabe, { verteilung, gesamt, offen }: UvStand): Abschnitt[] {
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
    offen.length > 0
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
    { titel: "Unfallversicherung", felder: [...traegerFelder(e.uv), ...werte(erste!)] },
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

export function uvMeldungen(e: WeitereEingabe): DeuevMeldung[] {
  const jahre = [...new Set(e.abrechnungen.map((a) => a.jahr))];
  return jahre.flatMap((jahr) => {
    const stand = uvStand(e, jahr);
    if (!stand) return [];
    const ende = endeDerPersonen(e.uv.ende?.(jahr) ?? null);
    const { erster } = monatsgrenzen(jahr, 1);
    const { letzter } = monatsgrenzen(jahr, 12);
    const p = personAm(e, e.person.lohn.austritt && e.person.lohn.austritt < letzter ? e.person.lohn.austritt : letzter);
    const { vorgetragenBis, offen } = stand;
    return [
      fertig(
        {
          gegenstand: meldungGegenstand("uv", e.employeeId, String(jahr)),
          art: "uv",
          grund: "92",
          titel: `UV-Jahresmeldung ${jahr} ${nameVon(p)}`,
          formular: FORMULAR["92"],
          anlass: uvAnlass(jahr, ende),
          frist: uvFrist(e, jahr, ende),
          abschnitte: [empfaengerAbschnitt(p), personAbschnitt(p), meldesachverhalt("92", p, erster, letzter), ...uvAbschnitte(e, stand)],
        },
        [
          "Der Zeitraum ist immer das ganze Kalenderjahr, auch bei Eintritt oder Austritt im Jahr. Schließt der Betrieb oder endet die letzte Beschäftigung, ist die Meldung schon mit der nächsten Abrechnung fällig.",
          ...(vorgetragenBis > 0 ? [`Mit den Werten des bisherigen Programms bis ${monatText(jahr)(vorgetragenBis)}.`] : []),
          ...(offen.length > 0 ? [`Ohne festgeschriebene Abrechnung: ${offen.map(monatText(jahr)).join(", ")}.`] : []),
          ...(e.uv.hoechstbetrag(jahr) === null ? ["Ein Höchstentgelt deiner Berufsgenossenschaft ist nicht hinterlegt; das Entgelt steht ungekürzt da."] : []),
        ],
      ),
    ];
  });
}
