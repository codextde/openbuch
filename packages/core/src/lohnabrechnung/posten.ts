import { istPauschal, type Lohnposten, PAUSCHALSATZ, VERRECHNUNG } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { aktivrenteAus } from "../openbuch/lohn-aktivrente.ts";
import { FAHRRAD_LOHNART } from "../openbuch/lohn-fahrrad.ts";
import { VORSORGE_LOHNART } from "../openbuch/lohn-vorsorge.ts";
import type { Bundesland } from "../steuernummer.ts";
import { DIENSTWAGEN_LOHNART } from "./dienstwagen-bezug.ts";
import { pauschalBesteuert, pauschaleSteuer } from "./pauschal.ts";
import type { Bestandteil, LohnStammdaten, Steuern } from "./typen.ts";

/** Aus den Posten: was neben dem Grundlohn laufend und einmalig zu versteuern und zu verbeitragen ist */
export function postenSummen(posten: readonly Lohnposten[]) {
  const summe = (trifftZu: (p: Lohnposten) => boolean): Cents => posten.filter(trifftZu).reduce((s, p) => s + p.betrag, 0);
  return {
    steuerLaufend: summe((p) => p.steuer === "laufend"),
    steuerEinmalig: summe((p) => p.steuer === "einmalig" || p.steuer === "abfindung"),
    abfindung: summe((p) => p.steuer === "abfindung"),
    svLaufend: summe((p) => p.sv === "laufend"),
    svEinmalig: summe((p) => p.sv === "einmalig"),
    brutto: summe((p) => p.wirkung === "geld" || p.wirkung === "sachbezug"),
    sachbezug: summe((p) => p.wirkung === "sachbezug"),
    // Eine private Rückzahlung ist schon beim Betrieb, sie ändert die Auszahlung nicht
    netto: summe((p) => p.wirkung === "netto" && p.lohnart !== "rueckzahlung"),
  };
}

/** Pauschale Steuer eines Postens; im Minijob kommt sie zur Pauschsteuer dazu, die nur das beitragspflichtige Entgelt erfasst (§ 40a Abs. 2 EStG) */
const pauschalsteuer = (p: Lohnposten, s: LohnStammdaten, land: Bundesland, vereinfacht: boolean): Bestandteil["pauschal"] =>
  istPauschal(p.steuer) ? pauschaleSteuer(p.betrag, PAUSCHALSATZ[p.steuer], s, land, vereinfacht) : undefined;

/** Ob aus dem Lohn Beiträge fällig sind; kurzfristig und im vorgeschriebenen Praktikum im Studium nur Umlagen */
export const beitragspflichtig = (s: LohnStammdaten): boolean => s.art !== "ggf" && !s.kurzfristig && s.versicherung?.rv !== "frei";

/** Laufender Lohn für Erstattung und Mutterschaftsgeld, auch wo aus ihm keine Beiträge fällig sind */
export const laufenderLohn = (bestandteile: readonly Bestandteil[], s: LohnStammdaten): Bestandteil[] =>
  bestandteile.filter((b) => b.laufend && b.gesamtbrutto && (b.svPflichtig || b.pauschalBesteuert || (b.steuerpflichtig && !beitragspflichtig(s))));

/** Bestandteile der Abrechnung aus den Posten; die Steuern auf alles Einmalige stehen am ersten einmaligen Posten */
export function postenBestandteile(
  posten: readonly Lohnposten[],
  s: LohnStammdaten,
  land: Bundesland,
  einmalig: { steuern: Steuern | null; vorarbeitgeber: Cents | undefined; nachAustritt: Cents | undefined; beitragsfrei: boolean },
  vereinfacht = false,
): Bestandteil[] {
  const allesPauschal = pauschalBesteuert(s);
  const erster = posten.findIndex((p) => (p.steuer === "einmalig" && !allesPauschal) || p.steuer === "abfindung");
  return posten.map((p, i) => {
    const pauschal = pauschalsteuer(p, s, land, vereinfacht);
    const steuerpflichtig = p.steuer === "laufend" || p.steuer === "einmalig" || p.steuer === "abfindung";
    // Eine Abfindung fällt auch im Minijob nicht unter die Pauschsteuer
    const mitPauschsteuer = allesPauschal && p.steuer !== "abfindung";
    return {
      bezeichnung: p.bezeichnung,
      betrag: p.betrag,
      laufend: p.steuer !== "einmalig" && p.steuer !== "abfindung" && p.sv !== "einmalig",
      steuerpflichtig: steuerpflichtig && !mitPauschsteuer,
      pauschalBesteuert: steuerpflichtig && mitPauschsteuer,
      svPflichtig: p.sv !== "frei" && beitragspflichtig(s) && !einmalig.beitragsfrei,
      gesamtbrutto: p.wirkung === "geld" || p.wirkung === "sachbezug",
      lohnart: p.lohnart,
      ...(p.wirkung === "geld" ? {} : { wirkung: p.wirkung }),
      ...(p.lohnart === DIENSTWAGEN_LOHNART ? { sachbezug: "kfz" as const } : {}),
      ...(p.umsatz ? { umsatz: p.umsatz } : {}),
      ...(p.vorsorge ? { vorsorge: p.vorsorge } : {}),
      ...(p.dritte ? { dritte: p.dritte } : {}),
      ...(p.menge === undefined ? {} : { menge: p.menge }),
      ...(p.satz === undefined ? {} : { satz: p.satz }),
      ...(pauschal ? { pauschal } : {}),
      ...(i === erster && einmalig.steuern ? { steuern: einmalig.steuern } : {}),
      ...(i === erster && einmalig.vorarbeitgeber !== undefined ? { vorarbeitgeber: einmalig.vorarbeitgeber } : {}),
      ...(i === erster && einmalig.nachAustritt !== undefined ? { nachAustritt: einmalig.nachAustritt } : {}),
    };
  });
}

export const nettoposten = (lohnart: string, bezeichnung: string, betrag: Cents): Bestandteil => ({
  bezeichnung,
  betrag,
  laufend: true,
  steuerpflichtig: false,
  pauschalBesteuert: false,
  svPflichtig: false,
  gesamtbrutto: false,
  lohnart,
  wirkung: "netto",
});

/**
 * Offenen Vorschuss mit der Auszahlung verrechnen; reicht der Lohn nicht für die Abzüge, wird der fehlende Betrag zum
 * Vorschuss aus Überzahlung und die Auszahlung 0. Beides geht im nächsten Monat weiter.
 */
export function vorschussVerrechnen(auszahlung: Cents, offen: Cents): { auszahlung: Cents; posten: Bestandteil[] } {
  const verrechnet = Math.min(offen, Math.max(auszahlung, 0));
  if (auszahlung < 0) return { auszahlung: 0, posten: [nettoposten(VERRECHNUNG.ueberzahlung, "Vorschuss aus Überzahlung", -auszahlung)] };
  return {
    auszahlung: auszahlung - verrechnet,
    posten: verrechnet > 0 ? [nettoposten(VERRECHNUNG.vorschuss, "Verrechnung Vorschuss", -verrechnet)] : [],
  };
}

/** Vom Netto zur Auszahlung: Sachbezüge ab, Posten nach dem Netto, Zuschuss zur privaten Kranken- und Pflegeversicherung */
export function nachDemNetto(p: { bestandteile: readonly Bestandteil[]; netto: Cents; auszahlung: Cents }) {
  const summe = (posten: readonly Bestandteil[]) => posten.reduce((s, b) => s + b.betrag, 0);
  const sachbezuege = p.bestandteile.filter((b) => b.wirkung === "sachbezug" || b.sachbezug);
  // Beiträge zur Betriebsrente über den freien Beträgen: Lohn, der an den Anbieter geht
  const vorsorge = summe(sachbezuege.filter((b) => b.lohnart === VORSORGE_LOHNART));
  const sachbezug = summe(sachbezuege) - vorsorge;
  const posten = p.bestandteile.filter((b) => b.wirkung === "netto" && b.lohnart !== "rueckzahlung");
  return { sachbezug, vorsorge, posten, zuschuss: p.auszahlung - p.netto + sachbezug + vorsorge - summe(posten) };
}

/**
 * Pauschale Steuern des Betriebs, getrennt nach § 37b (`p30`) und allen übrigen Vorschriften (`p25`, auch § 40a EStG), wie sie die
 * Lohnsteuer-Anmeldung will; `vereinfacht` ist die Kirchensteuer daraus, die für alle zum ermäßigten Satz erhoben ist (Kz 47)
 */
export function pauschaleSteuern(bestandteile: readonly Bestandteil[]): { p25: Steuern; p30: Steuern; vereinfacht: Cents } {
  const summe = (nach37b: boolean): Steuern =>
    bestandteile.reduce(
      (s, { pauschal: p }) =>
        p && (p.satz === PAUSCHALSATZ.pauschal30) === nach37b
          ? { lohnsteuer: s.lohnsteuer + p.lohnsteuer, soli: s.soli + p.soli, kirchensteuer: s.kirchensteuer + p.kirchensteuer }
          : s,
      { lohnsteuer: 0, soli: 0, kirchensteuer: 0 },
    );
  return { p25: summe(false), p30: summe(true), vereinfacht: bestandteile.reduce((s, { pauschal: p }) => s + (p?.vereinfacht ? p.kirchensteuer : 0), 0) };
}

/**
 * Steuerfreie Bezüge im Lohnkonto (§ 4 Abs. 2 Nr. 4 LStDV), auch das Kurzarbeitergeld (§ 41 Abs. 1 Satz 4 EStG), ohne das Fahrrad nach
 * § 3 Nr. 37 EStG; Auslagenersatz und Vorschüsse sind kein Arbeitslohn
 */
export const steuerfreieBezuege = (bestandteile: readonly Bestandteil[]): Cents =>
  bestandteile
    .filter(
      (b) =>
        !b.steuerpflichtig &&
        !b.pauschalBesteuert &&
        !b.pauschal &&
        (b.wirkung !== "netto" || b.lohnart === "kurzarbeitergeld") &&
        b.lohnart !== FAHRRAD_LOHNART,
    )
    .reduce((s, b) => s + b.betrag, aktivrenteAus(bestandteile));

/**
 * Beitragspflichtiger Lohn, der weder nach den ELStAM noch pauschal besteuert ist, ohne die Aktivrente und eine Freistellung: Beiträge zur
 * Betriebsrente über 4 % der Beitragsbemessungsgrenze (§ 3 Nr. 63 EStG), Zuschläge über 25 € Grundlohn (§ 3b EStG, § 1 Abs. 1 Nr. 1 SvEV)
 */
export const steuerfreiMitBeitraegen = (bestandteile: readonly Bestandteil[]): Cents =>
  bestandteile
    .filter((b) => b.gesamtbrutto && b.svPflichtig && !b.steuerpflichtig && !b.pauschalBesteuert && !b.pauschal && !b.freistellung)
    .reduce((s, b) => s + b.betrag, 0);

/** Wie eine Abrechnung den offenen Vorschuss der Person ändert */
export const vorschussWirkung = (bestandteile: readonly Bestandteil[]): Cents =>
  bestandteile
    .filter((b) => b.lohnart === "vorschuss" || b.lohnart === "rueckzahlung" || b.lohnart === VERRECHNUNG.vorschuss || b.lohnart === VERRECHNUNG.ueberzahlung)
    .reduce((s, b) => s + b.betrag, 0);
