import { addDays } from "../holidays.ts";

/** Seit diesem Tag gilt § 506 BGB in der Fassung des BGBl. 2026 I Nr. 139 (Art. 229 § 71 EGBGB); ältere Verträge behalten das alte Recht */
const GILT_AB = "2026-11-20";
/** § 506 Abs. 1 Satz 2 Nr. 5 BGB: unentgeltliche Frist „von höchstens 50 Tagen nach Lieferung der Ware oder Erbringung der Leistung“ */
const FREIE_TAGE = 50;

/**
 * Hinweis zum langen Zahlungsziel für eine Privatperson: Über 50 Tage nach der Leistung ist es eine Finanzierungshilfe mit den Pflichten
 * des Verbraucherdarlehens. Gezählt ab dem späteren von Leistung und Rechnungsdatum, sonst träfe es jede spät geschriebene Rechnung: Wer eine
 * bestehende Forderung ohne Entgelt stundet, ist ausgenommen (Nr. 3).
 */
export function zahlungsaufschubHinweis(r: { privatperson: boolean; rechnungsdatum: string; leistungstag: string; faellig: string }): string | null {
  if (!r.privatperson || r.rechnungsdatum < GILT_AB) return null;
  // biome-ignore lint/complexity/useMathMinMax: ISO-Daten sind Zeichenketten, Math.max passt nicht
  const beginn = r.leistungstag > r.rechnungsdatum ? r.leistungstag : r.rechnungsdatum;
  if (r.faellig <= addDays(beginn, FREIE_TAGE)) return null;
  return `Für Privatpersonen sind nach der Leistung höchstens ${FREIE_TAGE} Tage Zahlungsziel frei. Darüber gelten die Regeln für Verbraucherdarlehen: Pflichtangaben, Prüfung der Kreditwürdigkeit und Widerrufsrecht (§ 506 Abs. 1 BGB).`;
}
