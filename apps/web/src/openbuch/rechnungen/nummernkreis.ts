import { circleKey, counterCircle, type FinalizedCircleRef, issueDateBeforeLastFinalized, kalenderjahr, monthlyCounterCircle } from "@haben/core";

export interface Nummernstand {
  kind: string;
  quote?: boolean;
  contactId: string | null;
  korrekturformat: string | null;
  numberFormat: string;
  numberRunning: boolean;
  numberMonthly: boolean;
  numberPerCustomer: boolean;
  numberCounters: Record<string, number>;
  lastFinalized: Record<string, FinalizedCircleRef>;
}

/**
 * Format, nächster Zähler und letzte Rechnung des Kreises, in dem der Beleg im Editor zählt, wie beim Festschreiben: beim Zähler
 * je Kunde der des gewählten Kunden, auch für Storno und Korrektur (#1426), außer sie haben einen eigenen (modules/rechnungen/openbuch/korrektur-nummern.ts).
 */
export function editorKreis(s: Nummernstand, datum: string) {
  const eigenes = !s.quote && s.kind !== "rechnung" ? s.korrekturformat : null;
  if (eigenes) {
    const kreis = String(-kalenderjahr(datum));
    const letzte = s.lastFinalized[kreis];
    return { format: eigenes, naechste: (s.numberCounters[kreis] ?? 0) + 1, kundenkreis: false, spaeter: letzte && datum < letzte.issueDate ? letzte : null };
  }
  const circle = s.numberMonthly ? monthlyCounterCircle(datum) : counterCircle(s.numberRunning, datum);
  const kunde = s.numberPerCustomer && s.contactId ? s.contactId : null;
  return {
    format: s.numberFormat,
    naechste: (s.numberCounters[circleKey(circle, kunde)] ?? 0) + 1,
    kundenkreis: kunde !== null,
    spaeter: s.quote ? null : issueDateBeforeLastFinalized(s.lastFinalized, s.numberRunning, datum, kunde, s.numberMonthly),
  };
}
