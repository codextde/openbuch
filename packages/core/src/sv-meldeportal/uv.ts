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
import { personAm, zeitraeume } from "./zeitraeume.ts";

/* Jahresmeldung zur Unfallversicherung (Grund 92, § 28a Abs. 2a SGB IV) */

export interface UvAngaben {
  /** Betriebsnummer des Unfallversicherungsträgers */
  betriebsnummer: string;
  unternehmensnummer: string;
  tarifstelle: string;
  /** Höchstes Entgelt je Person und Jahr nach der Satzung; null ohne Angabe */
  hoechstbetrag: Cents | null;
}

export interface WeitereEingabe extends MeldungenEingabe {
  uv: UvAngaben;
  /** Arbeitsstunden der hier abgerechneten Monate in Hundertsteln; null, wenn sie nicht feststehen */
  stunden: (jahr: number) => number | null;
}

const stundenText = (hundertstel: number) => String(Math.round(hundertstel / 100));

export function uvMeldungen(e: WeitereEingabe): DeuevMeldung[] {
  const jahre = [...new Set(e.abrechnungen.map((a) => a.jahr))];
  return jahre.flatMap((jahr) => {
    const { erster } = monatsgrenzen(jahr, 1);
    const { letzter } = monatsgrenzen(jahr, 12);
    const abrechnungen = e.abrechnungen.filter((a) => a.jahr === jahr && a.person.lohn.art !== "ggf");
    if (abrechnungen.length === 0) return [];
    const vortrag = e.vortrag?.(jahr) ?? null;
    const vorgetragen = vortrag !== null && vortrag.uvEntgelt !== null ? vortrag.bisMonat : 0;
    const ohne = zeitraeume(e, letzter).flatMap((z) =>
      Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => {
        const g = monatsgrenzen(jahr, m);
        return m > vorgetragen && z.von <= g.letzter && (z.bis === null || z.bis >= g.erster) && !abrechnungen.some((a) => a.monat === m) && !e.ruht?.(jahr, m);
      }),
    );
    const p = personAm(e, e.person.lohn.austritt && e.person.lohn.austritt < letzter ? e.person.lohn.austritt : letzter);
    const entgelt = Math.min(
      abrechnungen.reduce((s, a) => s + a.svBrutto + (a.zuschlaegeFrei ?? 0), vortrag?.uvEntgelt ?? 0),
      e.uv.hoechstbetrag ?? Number.POSITIVE_INFINITY,
    );
    const eigene = e.stunden(jahr);
    const stunden = eigene === null || (vortrag !== null && vortrag.uvStunden === null) ? null : eigene + (vortrag?.uvStunden ?? 0);
    const offen = ohne.length > 0;
    const einstellung = "fehlt unter Einstellungen › Lohn";
    return [
      fertig(
        {
          gegenstand: meldungGegenstand("uv", e.employeeId, String(jahr)),
          art: "uv",
          grund: "92",
          titel: `UV-Jahresmeldung ${jahr} ${nameVon(p)}`,
          formular: FORMULAR["92"],
          anlass: letzter,
          // § 28a Abs. 2a SGB IV
          frist: `${jahr + 1}-02-16`,
          abschnitte: [
            empfaengerAbschnitt(p),
            personAbschnitt(p),
            meldesachverhalt("92", p, erster, letzter),
            {
              titel: "Unfallversicherung",
              felder: [
                pflicht("Betriebsnummer des Unfallversicherungsträgers", e.uv.betriebsnummer, einstellung),
                pflicht("Unternehmensnummer", e.uv.unternehmensnummer, einstellung),
                pflicht("Gefahrtarifstelle", e.uv.tarifstelle, einstellung),
                offen
                  ? pflicht("Beitragspflichtiges Entgelt zur Unfallversicherung in Euro", "", "siehe Hinweise")
                  : feld("Beitragspflichtiges Entgelt zur Unfallversicherung in Euro", vollerEuro(entgelt), { hinweis: "volle Euro" }),
                stunden === null
                  ? pflicht(
                      "Arbeitsstunden",
                      "",
                      eigene === null ? "Die Arbeitszeit je Wochentag fehlt in den Stammdaten" : "Die Stunden aus dem bisherigen Programm fehlen",
                    )
                  : feld("Arbeitsstunden", stundenText(stunden), {
                      hinweis: "geleistete Stunden: hier aus der vereinbarten Arbeitszeit ohne Feiertage und Urlaub. Hast du Aufzeichnungen, nimm die",
                    }),
              ],
            },
          ],
        },
        [
          "Der Zeitraum ist immer das ganze Kalenderjahr, auch bei Eintritt oder Austritt im Jahr. Schließt der Betrieb oder endet die letzte Beschäftigung, ist die Meldung schon mit der nächsten Abrechnung fällig.",
          ...(vorgetragen > 0 ? [`Mit den Werten des bisherigen Programms bis ${String(vorgetragen).padStart(2, "0")}/${jahr}.`] : []),
          ...(offen ? [`Ohne festgeschriebene Abrechnung: ${ohne.map((m) => `${String(m).padStart(2, "0")}/${jahr}`).join(", ")}.`] : []),
          ...(e.uv.hoechstbetrag === null ? ["Ein Höchstentgelt deiner Berufsgenossenschaft ist nicht hinterlegt; das Entgelt steht ungekürzt da."] : []),
        ],
      ),
    ];
  });
}
