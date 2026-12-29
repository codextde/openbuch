import { lohnsteuerVorlaeufig } from "../lohnsteuer/index.ts";
import {
  type SvBeitraege,
  svBeschaeftigtJahr,
  type SvBeschaeftigtWerte,
  type SvJahreswerte,
  sozialversicherungJahr,
  type WerteStand,
} from "../sozialversicherung/index.ts";
import type { Cents } from "../money.ts";

/** Steckt der vorläufige Wert in dieser Abrechnung? Genannt wird nur, was am Ergebnis etwas ändern kann. */
function imMinijob(wert: keyof SvJahreswerte, sv: SvBeitraege): boolean {
  return wert === "minijobU1" ? sv.umlagen.u1 > 0 : wert.startsWith("minijob");
}

function beiBeschaeftigten(wert: keyof SvBeschaeftigtWerte, sv: SvBeitraege, e: { entgelt: Cents; kinderlos: boolean }): boolean {
  if (wert === "faktorF") return sv.bemessung.arbeitnehmer !== null;
  if (wert === "pvZuschlagKinderlos") return e.kinderlos && sv.pv.an > 0;
  // Ohne die Pflegereform läge die Grenze der Pflegeversicherung 2027 bei 6.075 €; darunter ändert sich nichts
  if (wert === "bbgPv") return e.entgelt > 6075_00 && (sv.pv.an > 0 || (sv.zuschuss?.pv ?? 0) > 0);
  return true;
}

/** Fassung der Jahreswerte und die vorläufigen darunter; null für Jahre, deren Werte immer feststanden */
export function werteStand(jahr: number, sv: SvBeitraege, e: { entgelt: Cents; kinderlos: boolean }): WerteStand | null {
  const stand = sozialversicherungJahr(jahr);
  if (!stand?.version) return null;
  const lohnsteuer = sv.personengruppe === "minijob" ? null : lohnsteuerVorlaeufig(jahr);
  const minijob = Object.entries(stand.vorlaeufig ?? {}) as [keyof SvJahreswerte, string][];
  const beschaeftigt = Object.entries(svBeschaeftigtJahr(jahr)?.vorlaeufig ?? {}) as [keyof SvBeschaeftigtWerte, string][];
  const beitraege =
    sv.personengruppe === "minijob"
      ? minijob.filter(([wert]) => imMinijob(wert, sv))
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
