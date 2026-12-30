import { lohnkirchensteuer } from "../lohnsteuer/index.ts";
import { type Lohnposten, PAUSCHALSATZ, VERRECHNUNG } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import type { Bundesland } from "../steuernummer.ts";
import { DIENSTWAGEN_LOHNART } from "./dienstwagen-bezug.ts";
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

/**
 * Pauschale Lohnsteuer des Betriebs mit Soli und, nur für Kirchenmitglieder, Kirchensteuer zum vollen Satz (Nachweisverfahren).
 * Im Minijob kommt sie zur Pauschsteuer dazu, die nur das beitragspflichtige Entgelt erfasst (§ 40a Abs. 2 EStG).
 */
function pauschalsteuer(p: Lohnposten, s: LohnStammdaten, land: Bundesland): Bestandteil["pauschal"] {
  if (p.steuer !== "pauschal25" && p.steuer !== "pauschal30") return undefined;
  const satz = PAUSCHALSATZ[p.steuer];
  const lohnsteuer = Math.floor((p.betrag * satz) / 10_000);
  return { satz, lohnsteuer, soli: Math.floor((lohnsteuer * 55) / 1000), kirchensteuer: s.konfession ? lohnkirchensteuer(lohnsteuer, land) : 0 };
}

/** Bestandteile der Abrechnung aus den Posten; die Steuern auf alles Einmalige stehen am ersten einmaligen Posten */
export function postenBestandteile(
  posten: readonly Lohnposten[],
  s: LohnStammdaten,
  land: Bundesland,
  einmalig: { steuern: Steuern | null; vorarbeitgeber: Cents | undefined },
): Bestandteil[] {
  const minijob = s.art === "minijob";
  const erster = posten.findIndex((p) => (p.steuer === "einmalig" && !minijob) || p.steuer === "abfindung");
  return posten.map((p, i) => {
    const pauschal = pauschalsteuer(p, s, land);
    const steuerpflichtig = p.steuer === "laufend" || p.steuer === "einmalig" || p.steuer === "abfindung";
    // Eine Abfindung fällt auch im Minijob nicht unter die Pauschsteuer
    const mitPauschsteuer = minijob && p.steuer !== "abfindung";
    return {
      bezeichnung: p.bezeichnung,
      betrag: p.betrag,
      laufend: p.steuer !== "einmalig" && p.steuer !== "abfindung" && p.sv !== "einmalig",
      steuerpflichtig: steuerpflichtig && !mitPauschsteuer,
      pauschalBesteuert: steuerpflichtig && mitPauschsteuer,
      svPflichtig: p.sv !== "frei" && s.art !== "ggf",
      gesamtbrutto: p.wirkung === "geld" || p.wirkung === "sachbezug",
      lohnart: p.lohnart,
      ...(p.wirkung === "geld" ? {} : { wirkung: p.wirkung }),
      ...(p.lohnart === DIENSTWAGEN_LOHNART ? { sachbezug: "kfz" as const } : {}),
      ...(p.menge === undefined ? {} : { menge: p.menge }),
      ...(p.satz === undefined ? {} : { satz: p.satz }),
      ...(pauschal ? { pauschal } : {}),
      ...(i === erster && einmalig.steuern ? { steuern: einmalig.steuern } : {}),
      ...(i === erster && einmalig.vorarbeitgeber !== undefined ? { vorarbeitgeber: einmalig.vorarbeitgeber } : {}),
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
  const sachbezug = p.bestandteile.filter((b) => b.wirkung === "sachbezug" || b.sachbezug).reduce((s, b) => s + b.betrag, 0);
  const posten = p.bestandteile.filter((b) => b.wirkung === "netto" && b.lohnart !== "rueckzahlung");
  return { sachbezug, posten, zuschuss: p.auszahlung - p.netto + sachbezug - posten.reduce((s, b) => s + b.betrag, 0) };
}

/** Pauschale Steuern des Betriebs, getrennt nach § 40 Abs. 2 und § 37b EStG, wie sie die Lohnsteuer-Anmeldung will */
export function pauschaleSteuern(bestandteile: readonly Bestandteil[]): { p25: Steuern; p30: Steuern } {
  const summe = (satz: number): Steuern =>
    bestandteile.reduce(
      (s, { pauschal: p }) =>
        p?.satz === satz ? { lohnsteuer: s.lohnsteuer + p.lohnsteuer, soli: s.soli + p.soli, kirchensteuer: s.kirchensteuer + p.kirchensteuer } : s,
      { lohnsteuer: 0, soli: 0, kirchensteuer: 0 },
    );
  return { p25: summe(PAUSCHALSATZ.pauschal25), p30: summe(PAUSCHALSATZ.pauschal30) };
}

/** Steuerfreie Bezüge im Lohnkonto (§ 4 Abs. 2 Nr. 4 LStDV); Auslagenersatz und Vorschüsse sind kein Arbeitslohn */
export const steuerfreieBezuege = (bestandteile: readonly Bestandteil[]): Cents =>
  bestandteile.filter((b) => !b.steuerpflichtig && !b.pauschalBesteuert && !b.pauschal && b.wirkung !== "netto").reduce((s, b) => s + b.betrag, 0);

/** Wie eine Abrechnung den offenen Vorschuss der Person ändert */
export const vorschussWirkung = (bestandteile: readonly Bestandteil[]): Cents =>
  bestandteile
    .filter((b) => b.lohnart === "vorschuss" || b.lohnart === "rueckzahlung" || b.lohnart === VERRECHNUNG.vorschuss || b.lohnart === VERRECHNUNG.ueberzahlung)
    .reduce((s, b) => s + b.betrag, 0);
