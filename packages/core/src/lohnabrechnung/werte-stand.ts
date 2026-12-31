import { lohnsteuerVorlaeufig } from "../lohnsteuer/index.ts";
import {
  type SvBeitraege,
  svBeschaeftigtJahr,
  type SvBeschaeftigtWerte,
  type SvJahreswerte,
  sozialversicherungJahr,
  type WerteStand,
} from "../sozialversicherung/index.ts";

/** Steckt der vorläufige Wert in dieser Abrechnung? Genannt wird nur, was am Ergebnis etwas ändern kann. */
const beiBeschaeftigten = (wert: keyof SvBeschaeftigtWerte, sv: SvBeitraege, e: { kinderlos: boolean }): boolean =>
  wert !== "pvZuschlagKinderlos" || (e.kinderlos && sv.pv.an > 0);

/** Fassung der Jahreswerte und die vorläufigen darunter; null für Jahre, deren Werte immer feststanden */
export function werteStand(jahr: number, sv: SvBeitraege, e: { kinderlos: boolean; pauschal: boolean }): WerteStand | null {
  const stand = sozialversicherungJahr(jahr);
  if (!stand?.version) return null;
  const lohnsteuer = e.pauschal ? null : lohnsteuerVorlaeufig(jahr);
  const minijob = Object.entries(stand.vorlaeufig ?? {}) as [keyof SvJahreswerte, string][];
  const beschaeftigt = Object.entries(svBeschaeftigtJahr(jahr)?.vorlaeufig ?? {}) as [keyof SvBeschaeftigtWerte, string][];
  const beitraege =
    sv.personengruppe === "minijob" || sv.personengruppe === "kurzfristig"
      ? minijob
      : sv.personengruppe === "beschaeftigt"
        ? beschaeftigt.filter(([wert]) => beiBeschaeftigten(wert, sv, e))
        : [];
  return { version: stand.version, vorlaeufig: [...(lohnsteuer ? [lohnsteuer] : []), ...beitraege.map(([, text]) => text)] };
}

/** Hinweis für Oberfläche und Entgeltabrechnung */
export const vorlaeufigText = (stand: WerteStand | undefined): string | null =>
  stand && stand.vorlaeufig.length > 0
    ? `Vorläufig gerechnet mit dem, was heute gilt: ${stand.vorlaeufig.join("; ")}. Ändert sich ein Wert, ist der Monat neu zu rechnen.`
    : null;
