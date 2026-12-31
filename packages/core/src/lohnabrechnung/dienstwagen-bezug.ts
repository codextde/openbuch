import type { Lohnposten } from "../lohnarten.ts";
import { dienstwagenBestandteile, dienstwagenImMonat, dienstwagenSachbezug } from "./dienstwagen.ts";
import { monatsgrenzen } from "./kalender.ts";
import type { LohnDienstwagen, LohnStammdaten, RegelmaessigeBezuege } from "./typen.ts";

/*
 * Der Dienstwagen neben den übrigen Bezügen: laufender Sachbezug, bei Beschäftigten auch beitragspflichtig, mit den Werten des
 * Steuerrechts (§ 14 Abs. 1, § 17 Abs. 1 SGB IV, § 3 Abs. 1 Satz 3 SvEV). Er gehört zum regelmäßigen Entgelt, nach dem sich
 * Übergangsbereich und Versicherungspflicht in der Krankenversicherung richten.
 */

export const DIENSTWAGEN_LOHNART = "dienstwagen";

export const dienstwagenPosten = (wagen: LohnDienstwagen): Lohnposten[] =>
  dienstwagenBestandteile(wagen).map(({ bezeichnung, betrag }) => ({
    lohnart: DIENSTWAGEN_LOHNART,
    bezeichnung,
    betrag,
    steuer: "laufend",
    sv: "laufend",
    wirkung: "sachbezug",
  }));

/** Wiederkehrende Bezüge des Monats mit dem Dienstwagen */
export function mitDienstwagen(
  regelmaessig: RegelmaessigeBezuege | undefined,
  s: Pick<LohnStammdaten, "dienstwagen">,
  jahr: number,
  monat: number,
): RegelmaessigeBezuege | undefined {
  const wagen = dienstwagenImMonat(s.dienstwagen, monatsgrenzen(jahr, monat));
  if (!wagen) return regelmaessig;
  const { privat, fahrten } = dienstwagenSachbezug(wagen);
  const { monatlich, imJahr, steuerMonatlich } = regelmaessig ?? { monatlich: 0, imJahr: 0, steuerMonatlich: 0 };
  return { monatlich: monatlich + privat + fahrten, imJahr, steuerMonatlich: steuerMonatlich + privat + fahrten };
}
