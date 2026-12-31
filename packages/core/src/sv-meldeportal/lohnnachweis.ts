import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { type DeuevMeldung, feld, fertig, nameVon, pflicht, vollerEuro } from "./abschnitte.ts";
import { type Abschnitt, datumText } from "./typen.ts";
import {
  GETEILT,
  monatText,
  nummerFehlt,
  teilKennung,
  teilText,
  UV_ENDE,
  type UvAngaben,
  uvAnlass,
  uvBezeichnung,
  uvFrist,
  type UvStand,
  uvStand,
  type UvTeil,
  uvTeileVon,
  type WeitereEingabe,
} from "./uv.ts";
import { UV_TRAEGER } from "./uv-traeger.ts";
import { type UvSumme, uvTarifstellenImJahr } from "./uv-verteilung.ts";

/*
 * Lohnnachweis an die Berufsgenossenschaft oder Unfallkasse (§ 165 SGB VII, § 99 SGB IV): Summen des Betriebs je
 * Gefahrtarifstelle zum Abtippen in das Formular „UV-Lohnnachweis“ des SV-Meldeportals. Felder und Rundung nach der
 * Verfahrensbeschreibung der DGUV 2.4, Kapitel 3.3.1.
 */

export const LOHNNACHWEIS_FORMULAR = "UV-Lohnnachweis (an BG oder Unfallkasse)";

export const lohnnachweisGegenstand = (teil: UvTeil): string => `lohnnachweis:betrieb:${teilKennung(teil)}`;

export interface LohnnachweisPerson {
  employeeId: string;
  name: string;
  unternehmensnummer: string;
  stand: UvStand;
  /** Je Tarifstelle volle Euro und aufgerundete Stunden; null, solange die Zuordnung fehlt */
  teile: { tarifstelle: UvSumme["tarifstelle"]; euro: number; stunden: number | null }[] | null;
}

/** Was jede Person zum Lohnnachweis dieses Teils beiträgt */
export function lohnnachweisPersonen(personen: readonly WeitereEingabe[], teil: UvTeil): LohnnachweisPerson[] {
  return personen.flatMap((e) => {
    const stand = uvStand(e, teil);
    if (!stand) return [];
    const teile =
      stand.verteilung?.eigene.map((s) => ({
        tarifstelle: s.tarifstelle,
        euro: Number(vollerEuro(s.entgelt)),
        stunden: s.stunden === null ? null : Math.ceil(s.stunden / 100),
      })) ?? null;
    return [{ employeeId: e.employeeId, name: nameVon(e.person), unternehmensnummer: teil.unternehmensnummer, stand, teile }];
  });
}

/** Erster und letzter Beschäftigungstag in den Monaten, die in den Nachweis einfließen, auch von Personen ohne Unfallversicherung */
function zeitraum(personen: readonly WeitereEingabe[], { jahr, von, bis }: UvTeil): { von: string; bis: string } {
  const darin = (monat: number) => monatsgrenzen(jahr, monat).erster <= bis && monatsgrenzen(jahr, monat).letzter >= von;
  const monate = personen.flatMap((e) => e.abrechnungen.filter((a) => a.jahr === jahr && darin(a.monat)).map((a) => ({ a, e })));
  if (monate.length === 0) return { von, bis };
  const tage = (monat: number) => monate.filter((x) => x.a.monat === monat).map((x) => x.e.person.lohn);
  const erster = monatsgrenzen(jahr, Math.min(...monate.map((x) => x.a.monat)));
  const letzter = monatsgrenzen(jahr, Math.max(...monate.map((x) => x.a.monat)));
  const beginn = tage(Number(erster.erster.slice(5, 7))).map((l) => [l.eintritt, erster.erster].sort()[1]!);
  const ende = tage(Number(letzter.erster.slice(5, 7))).map((l) => (l.austritt !== null && l.austritt < letzter.letzter ? l.austritt : letzter.letzter));
  return { von: [beginn.sort()[0]!, von].sort()[1]!, bis: [ende.sort().at(-1)!, bis].sort()[0]! };
}

function tarifAbschnitt(t: UvSumme["tarifstelle"], personen: readonly LohnnachweisPerson[], offen: boolean): Abschnitt {
  const teile = personen.flatMap((p) => (p.teile ?? []).filter((x) => x.tarifstelle.id === t.id && x.euro > 0));
  const stunden = teile.map((x) => x.stunden);
  return {
    titel: `Gefahrtarifstelle ${uvBezeichnung(t)}`,
    felder: [
      feld("Gefahrtarifstelle", t.nummer),
      offen
        ? pflicht("Summe der beitragspflichtigen Entgelte zur UV", "", "siehe Hinweise")
        : feld("Summe der beitragspflichtigen Entgelte zur UV", String(teile.reduce((s, x) => s + x.euro, 0)), { hinweis: "volle Euro, je Person gerundet" }),
      stunden.includes(null)
        ? pflicht("Summe der geleisteten Arbeitsstunden", "", "Bei mindestens einer Person fehlen Arbeitszeit oder Stunden")
        : feld("Summe der geleisteten Arbeitsstunden", String(stunden.reduce<number>((s, x) => s + (x ?? 0), 0)), { hinweis: "je Person aufgerundet" }),
      feld("Anzahl der Versicherten", String(teile.length), { hinweis: "wer in mehreren Tarifstellen arbeitet, zählt in jeder" }),
    ],
  };
}

/** „3, 10 bis 12/2026“ */
function monatsliste(monate: readonly number[], jahr: number): string {
  const teile: string[] = [];
  const sortiert = [...monate].sort((a, b) => a - b);
  for (const [i, von] of sortiert.entries()) {
    if (sortiert[i - 1] === von - 1) continue;
    const bis = sortiert.slice(i).findLast((m, k) => m === von + k)!;
    teile.push(bis === von ? String(von) : bis === von + 1 ? `${von}, ${bis}` : `${von} bis ${bis}`);
  }
  return `${teile.join(", ")}/${jahr}`;
}

const liste = (namen: readonly string[]) => [...new Set(namen)].join(", ");

function hinweiseZu(teil: UvTeil, personen: readonly LohnnachweisPerson[], uv: UvAngaben): string[] {
  const { jahr, ueberholt } = teil;
  const text = monatText(jahr);
  const offen = personen.filter((p) => p.stand.offen.length > 0).map((p) => `${p.name} (${monatsliste(p.stand.offen, jahr)})`);
  const ohneZuordnung = personen.filter((p) => !p.teile).map((p) => p.name);
  const vortrag = personen.filter((p) => p.stand.vorgetragenBis > 0).map((p) => p.stand.vorgetragenBis);
  return [
    "Die PIN steht im Schreiben deiner Berufsgenossenschaft; OpenBuch speichert sie nicht. Ruf im Portal zuerst die Stammdaten ab: Gemeldet werden genau die Tarifstellen, die es dort anzeigt.",
    ...(ueberholt
      ? [
          `Nach dem eingetragenen Ende gibt es wieder Lohn. Ein schon abgegebener Lohnnachweis mit dem Grund ${ueberholt} gilt nicht mehr: Storniere ihn sofort im SV-Meldeportal. Dieser hier ersetzt ihn mit dem Entgelt davor und danach.`,
        ]
      : []),
    ...(teil.insolvenz === "danach"
      ? [
          "Für die Zeit nach der Insolvenz gilt eine neue Unternehmensnummer mit eigener PIN. Das Entgelt davor steht im Lohnnachweis mit dem Grund UV08 und zählt hier nur für den Höchstbetrag.",
        ]
      : []),
    ...(personen.some((p) => p.stand.geteilt) ? [GETEILT] : []),
    ...(offen.length > 0 ? [`Ohne festgeschriebene Abrechnung: ${offen.join("; ")}.`] : []),
    ...(ohneZuordnung.length > 0 ? [`Ohne Gefahrtarifstelle: ${liste(ohneZuordnung)}. Die Zuordnung steht unter Lohn › Unfallversicherung.`] : []),
    ...(vortrag.length > 0
      ? [
          `Nur die Monate ab ${text(Math.max(...vortrag) + 1)}. Für die davor gibt das bisherige Programm einen eigenen Lohnnachweis mit dem Grund UV06 ab; sein Entgelt zählt hier nur für den Höchstbetrag.`,
        ]
      : []),
    ...(uv.hoechstbetrag(jahr) === null ? ["Der Höchstbetrag deines Trägers für dieses Jahr ist nicht hinterlegt; das Entgelt steht ungekürzt da."] : []),
  ];
}

/** Lohnnachweise der Jahre mit eigenen Abrechnungen; keine bei Trägern außerhalb des Verfahrens */
export function lohnnachweise(personen: readonly WeitereEingabe[], uv: UvAngaben, betriebsnummer: string): DeuevMeldung[] {
  if (UV_TRAEGER[uv.betriebsnummer]?.ohneLohnnachweis) return [];
  const jahre = [...new Set(personen.flatMap((e) => e.abrechnungen.map((a) => a.jahr)))].sort((a, b) => a - b);
  return jahre
    .flatMap((jahr) => uvTeileVon(uv, jahr))
    .flatMap((teil) => {
      const { jahr, ende } = teil;
      const versicherte = lohnnachweisPersonen(personen, teil);
      if (versicherte.length === 0) return [];
      const offen = versicherte.some((p) => p.stand.geteilt || p.stand.offen.length > 0 || !p.teile);
      const zeit = zeitraum(personen, teil);
      const tarifstellen = uvTarifstellenImJahr(uv.tarifstellen, jahr);
      return [
        fertig(
          {
            gegenstand: lohnnachweisGegenstand(teil),
            art: "lohnnachweis",
            grund: ende?.grund ?? "UV01",
            titel: `Lohnnachweis ${jahr} an die Unfallversicherung${teilText(teil)}`,
            formular: LOHNNACHWEIS_FORMULAR,
            anlass: uvAnlass(jahr, ende),
            frist: uvFrist({ zahltage: personen.flatMap((e) => e.zahltage) }, jahr, ende),
            abschnitte: [
              {
                titel: "Anmeldeinformationen",
                felder: [
                  pflicht("Betriebsnummer des Unternehmens", betriebsnummer, "fehlt unter Einstellungen › Lohn"),
                  pflicht("Betriebsnummer der die Abrechnung durchführenden Stelle", betriebsnummer, "fehlt unter Einstellungen › Lohn"),
                  pflicht("Unternehmensnummer beim UV-Träger", teil.unternehmensnummer, nummerFehlt(uv)),
                  pflicht("Betriebsnummer des UV-Trägers", uv.betriebsnummer, "fehlt unter Einstellungen › Lohn"),
                ],
              },
              {
                titel: "Meldung",
                felder: [
                  feld("Meldejahr", String(jahr)),
                  feld("Meldegrund", ende?.grund ?? "UV01", { hinweis: ende ? UV_ENDE[ende.grund] : "jährlicher Lohnnachweis" }),
                  feld("Zeitraum im Meldejahr von", datumText(zeit.von)),
                  feld("Zeitraum im Meldejahr bis", datumText(zeit.bis)),
                  feld("Anzahl der Versicherten", String(versicherte.filter((p) => !p.teile || p.teile.some((t) => t.euro > 0)).length)),
                ],
              },
              ...(tarifstellen.length === 0
                ? [{ titel: "Gefahrtarifstellen", felder: [pflicht("Gefahrtarifstelle", "", "fehlt unter Lohn › Unfallversicherung")] }]
                : tarifstellen.map((t) => tarifAbschnitt(t, versicherte, offen))),
            ],
          },
          hinweiseZu(teil, versicherte, uv),
        ),
      ];
    });
}
