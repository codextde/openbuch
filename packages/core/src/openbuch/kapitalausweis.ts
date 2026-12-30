import { type BilanzVermerk, VERMERK } from "../bilanzvermerke.ts";
import type { Abschluss, AbschlussKonto } from "../hgb-abschluss.ts";
import type { Cents } from "../money.ts";
import type { Kontenrahmen } from "../posting.ts";
import { istErgebnisverwendung, kapitalZuordnung, verrechnungZusammen } from "./gesellschafterkapital.ts";
import { GESELLSCHAFTERKONTEN, type GesellschafterRolle } from "./gesellschafterkonten.ts";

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
  /** Darlehens- und Verrechnungskonto: Guthaben positiv, überzogen negativ */
  verrechnung: Cents;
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
  getrennt: Cents;
  kapital: { anteile: Record<GesellschafterRolle, Cents>; ruecklagen: Cents; vortrag: Cents; ergebnis: Cents };
}

/**
 * Darlehens- und Verrechnungskonten: DATEV führt alle Gesellschafter auf denselben Konten. In der Bilanz steht je Person eine
 * Schuld oder eine Forderung; was der eine überzogen hat, mindert nicht das Guthaben des anderen (§ 246 Abs. 2 Satz 1 HGB).
 */
function verrechnungskonten(kontenrahmen: Kontenrahmen, report: Abschluss, anteile: readonly Kapitalanteil[]) {
  const je = (vorzeichen: 1 | -1) => anteile.reduce((s, k) => s + Math.max(0, k.verrechnung * vorzeichen), 0);
  const [schulden, forderungen] = [je(1), je(-1)];
  const verrechnung = (k: AbschlussKonto) => kapitalZuordnung(kontenrahmen, k.account)?.stelle === "darlehen";
  const gezeigt = (report.konten["aktiva.B"] ?? []).filter(verrechnung).reduce((s, k) => s + k.saldo, 0);
  // Je Konto mit seinen Einlagen und Entnahmen, wie es in den Restlaufzeiten steht
  const jeKonto = verrechnungZusammen(kontenrahmen, [...(report.konten["aktiva.B"] ?? []), ...(report.konten["passiva.C"] ?? [])].filter(verrechnung))
    .filter((k) => k.saldo > 0)
    .reduce((s, k) => s + k.saldo, 0);
  // Die Konten unter dem Posten ergeben denselben Betrag wie der Posten
  const zeilen = (posten: "aktiva.B" | "passiva.C", vorzeichen: 1 | -1) =>
    [
      ...(report.konten[posten] ?? []).filter((k) => !verrechnung(k)),
      ...ROLLEN.map((rolle) => ({
        account: GESELLSCHAFTERKONTEN[kontenrahmen][rolle].darlehen,
        saldo: -anteile.filter((k) => k.rolle === rolle && k.verrechnung * vorzeichen > 0).reduce((s, k) => s + k.verrechnung, 0),
      })).filter((k) => k.saldo !== 0),
    ].sort((a, b) => a.account.localeCompare(b.account));
  const konten = { ...report.konten, "aktiva.B": zeilen("aktiva.B", -1), "passiva.C": zeilen("passiva.C", 1) };
  return { schulden, forderungen, mehr: forderungen - gezeigt, getrennt: forderungen - jeKonto, konten };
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
  const konten = verrechnungskonten(kontenrahmen, report, kapitalanteile);
  const gesellschafterkonten: BilanzVermerk[] = [
    { posten: "aktiva.B", label: VERMERK.forderungenGesellschafter, betrag: konten.forderungen },
    { posten: "passiva.C", label: VERMERK.verbindlichkeitenGesellschafter, betrag: konten.schulden },
  ];
  const zeilen: [string, Cents][] = [
    ...ROLLEN.map((rolle): [string, Cents] => [ANTEIL[rolle], anteile[rolle]]),
    ["Rücklagen", ruecklagen],
    ["Kapital ohne Gesellschafter und Vortrag", vortrag],
    [ergebnis < 0 ? "Jahresfehlbetrag, noch nicht verteilt" : "Jahresüberschuss, noch nicht verteilt", ergebnis],
  ];
  return {
    report: {
      ...report,
      konten: konten.konten,
      bilanz: {
        ...report.bilanz,
        "passiva.A": eigenkapital,
        "aktiva.B": report.bilanz["aktiva.B"] + konten.mehr,
        "passiva.C": report.bilanz["passiva.C"] + konten.mehr,
      },
      aktiva: report.aktiva + fehlt + konten.mehr,
      passiva: report.passiva + fehlt + konten.mehr,
    },
    fehlbetraege,
    vermerke: [...zeilen.map(([label, betrag]): BilanzVermerk => ({ posten: "passiva.A", label, betrag })), ...gesellschafterkonten].filter(
      (v) => v.betrag !== 0,
    ),
    /** Um so viel sind Forderungen und Verbindlichkeiten höher als je Verrechnungskonto, weil je Person getrennt ausgewiesen wird */
    getrennt: konten.getrennt,
    kapital: { anteile, ruecklagen, vortrag, ergebnis },
  };
}
