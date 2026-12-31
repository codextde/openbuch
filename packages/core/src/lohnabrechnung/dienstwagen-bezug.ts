import type { Lohnposten } from "../lohnarten.ts";
import { type DienstwagenFahrten, type WagenMonat, wagenPosten, wagenRegelmaessig } from "../openbuch/lohn-dienstwagen.ts";
import { mitFahrraedern } from "../openbuch/lohn-fahrrad.ts";
import { mitVorsorge } from "../openbuch/lohn-vorsorge.ts";
import { mitVwl } from "../openbuch/lohn-vwl.ts";
import { dienstwagenBestandteile, dienstwagenImMonat, dienstwagenSachbezug } from "./dienstwagen.ts";
import { monatsgrenzen } from "./kalender.ts";
import type { LohnDienstwagen, LohnStammdaten, RegelmaessigeBezuege } from "./typen.ts";

/*
 * Der Dienstwagen neben den übrigen Bezügen: laufender Sachbezug, bei Beschäftigten auch beitragspflichtig, mit den Werten des
 * Steuerrechts (§ 14 Abs. 1, § 17 Abs. 1 SGB IV, § 3 Abs. 1 Satz 3 SvEV). Er gehört zum regelmäßigen Entgelt, nach dem sich
 * Übergangsbereich und Versicherungspflicht in der Krankenversicherung richten.
 */

export const DIENSTWAGEN_LOHNART = "dienstwagen";

export const dienstwagenPosten = (wagen: LohnDienstwagen, monat: WagenMonat): Lohnposten[] =>
  wagen.zusatz ? wagenPosten(wagen, DIENSTWAGEN_LOHNART, monat) : ohneZusatz(wagen);

const ohneZusatz = (wagen: LohnDienstwagen): Lohnposten[] =>
  dienstwagenBestandteile(wagen).map(({ bezeichnung, betrag }) => ({
    lohnart: DIENSTWAGEN_LOHNART,
    bezeichnung,
    betrag,
    steuer: "laufend",
    sv: "laufend",
    wirkung: "sachbezug",
  }));

/** Wiederkehrende Bezüge des Monats mit dem, was aus den Stammdaten kommt: Dienstwagen, Fahrräder, Betriebsrente, vermögenswirksame Leistungen */
export function mitDienstwagen(
  regelmaessig: RegelmaessigeBezuege | undefined,
  s: Pick<LohnStammdaten, "dienstwagen" | "fahrraeder" | "vorsorge" | "vwl">,
  jahr: number,
  monat: number,
  strecken?: DienstwagenFahrten,
): RegelmaessigeBezuege | undefined {
  const grenzen = monatsgrenzen(jahr, monat);
  const wagen = dienstwagenImMonat(s.dienstwagen, grenzen);
  const mitVertraegen = mitVwl(mitVorsorge(regelmaessig, s.vorsorge, jahr, monat), s.vwl, jahr, monat);
  const mitRad = mitFahrraedern(mitVertraegen, s.fahrraeder, grenzen);
  if (!wagen) return mitRad;
  const { monatlich, imJahr, steuerMonatlich } = mitRad ?? { monatlich: 0, imJahr: 0, steuerMonatlich: 0 };
  if (wagen.zusatz) {
    const mehr = wagenRegelmaessig(wagen, jahr, strecken ?? null);
    return { monatlich: monatlich + mehr, imJahr, steuerMonatlich: steuerMonatlich + mehr };
  }
  const { privat, fahrten } = dienstwagenSachbezug(wagen);
  return { monatlich: monatlich + privat + fahrten, imJahr, steuerMonatlich: steuerMonatlich + privat + fahrten };
}
