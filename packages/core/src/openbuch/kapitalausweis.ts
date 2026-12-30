import type { BilanzVermerk } from "../bilanzvermerke.ts";
import type { Abschluss } from "../hgb-abschluss.ts";
import type { Cents } from "../money.ts";
import type { Kontenrahmen } from "../posting.ts";
import { istErgebnisverwendung } from "./gesellschafterkapital.ts";
import type { GesellschafterRolle } from "./gesellschafterkonten.ts";

/*
 * Eigenkapital einer Personengesellschaft in der Bilanz (§ 264c Abs. 2 HGB): Kapitalanteile der persönlich Haftenden und der
 * Kommanditisten getrennt, Rücklagen, Vortrag und Ergebnis. Ein negativer Kapitalanteil steht nicht im Eigenkapital, sondern
 * am Schluss der Aktivseite (§ 264c Abs. 2 Satz 5 und 6, § 268 Abs. 3 HGB). Für OHG und KG mit einer natürlichen Person als
 * persönlich Haftendem ist die Gliederung nicht vorgeschrieben, aber üblich.
 */

export interface Kapitalanteil {
  rolle: GesellschafterRolle;
  /** Eigenkapital zum Stichtag, Guthaben positiv */
  betrag: Cents;
}

export interface Fehlbetrag {
  rolle: GesellschafterRolle;
  label: string;
  betrag: Cents;
}

const FEHLBETRAG: Record<GesellschafterRolle, string> = {
  vollhafter: "Nicht durch Vermögenseinlagen gedeckter Verlustanteil persönlich haftender Gesellschafter",
  teilhafter: "Nicht durch Vermögenseinlagen gedeckter Verlustanteil der Kommanditisten",
};
const ANTEIL: Record<GesellschafterRolle, string> = {
  vollhafter: "Kapitalanteile persönlich haftender Gesellschafter",
  teilhafter: "Kapitalanteile der Kommanditisten",
};
const ROLLEN = ["vollhafter", "teilhafter"] as const satisfies readonly GesellschafterRolle[];

/** Rücklagen, auch die gesamthänderisch gebundene (SKR04 2959) */
const RUECKLAGEN: Record<Kontenrahmen, readonly [string, string]> = { SKR03: ["0840", "0859"], SKR04: ["2920", "2969"] };

/** Vom Jahresergebnis schon auf Gesellschafter verteilt: Soll auf den Konten der Ergebnisverwendung */
export const verteiltesErgebnis = (report: Abschluss): Cents =>
  (report.konten["passiva.A"] ?? []).filter((k) => istErgebnisverwendung(k.account)).reduce((s, k) => s + k.saldo, 0);

export interface Kapitalausweis {
  /** Bilanz mit den Fehlbeträgen auf der Aktivseite */
  report: Abschluss;
  fehlbetraege: Fehlbetrag[];
  vermerke: BilanzVermerk[];
  kapital: { anteile: Record<GesellschafterRolle, Cents>; ruecklagen: Cents; vortrag: Cents; ergebnis: Cents };
}

export function kapitalausweis(kontenrahmen: Kontenrahmen, report: Abschluss, kapitalanteile: readonly Kapitalanteil[]): Kapitalausweis {
  const je = (rolle: GesellschafterRolle, vorzeichen: 1 | -1) =>
    kapitalanteile.filter((k) => k.rolle === rolle && k.betrag * vorzeichen > 0).reduce((s, k) => s + Math.abs(k.betrag), 0);
  const fehlbetraege = ROLLEN.map((rolle) => ({ rolle, label: FEHLBETRAG[rolle], betrag: je(rolle, -1) })).filter((f) => f.betrag > 0);
  const fehlt = fehlbetraege.reduce((s, f) => s + f.betrag, 0);
  const eigenkapital = report.bilanz["passiva.A"] + fehlt;
  const anteile = { vollhafter: je("vollhafter", 1), teilhafter: je("teilhafter", 1) };
  const [von, bis] = RUECKLAGEN[kontenrahmen];
  const ruecklagen = (report.konten["passiva.A"] ?? []).filter((k) => k.account >= von && k.account <= bis).reduce((s, k) => s - k.saldo, 0);
  const ergebnis = report.jahresergebnis - verteiltesErgebnis(report);
  const vortrag = eigenkapital - anteile.vollhafter - anteile.teilhafter - ruecklagen - ergebnis;
  const zeilen: [string, Cents][] = [
    ...ROLLEN.map((rolle): [string, Cents] => [ANTEIL[rolle], anteile[rolle]]),
    ["Rücklagen", ruecklagen],
    ["Kapital ohne Gesellschafter und Vortrag", vortrag],
    [ergebnis < 0 ? "Jahresfehlbetrag, noch nicht verteilt" : "Jahresüberschuss, noch nicht verteilt", ergebnis],
  ];
  return {
    report: {
      ...report,
      bilanz: { ...report.bilanz, "passiva.A": eigenkapital },
      aktiva: report.aktiva + fehlt,
      passiva: report.passiva + fehlt,
    },
    fehlbetraege,
    vermerke: zeilen.filter(([, betrag]) => betrag !== 0).map(([label, betrag]) => ({ posten: "passiva.A", label, betrag })),
    kapital: { anteile, ruecklagen, vortrag, ergebnis },
  };
}
