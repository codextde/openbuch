import { addDays } from "../holidays.ts";

/** Seit diesem Tag gilt § 506 BGB in der Fassung des BGBl. 2026 I Nr. 139 (Art. 229 § 71 EGBGB); ältere Verträge behalten das alte Recht */
const GILT_AB = "2026-11-20";
/** § 506 Abs. 1 Satz 2 Nr. 5 BGB: unentgeltliche Frist „von höchstens 50 Tagen nach Lieferung der Ware oder Erbringung der Leistung“ */
const FREIE_TAGE = 50;

const tage = (von: string, bis: string) => Math.round((Date.parse(bis) - Date.parse(von)) / 86_400_000);

/**
 * Hinweis zum langen Zahlungsziel für eine Privatperson: Über 50 Tage nach der Leistung ist es eine Finanzierungshilfe mit den Pflichten
 * des Verbraucherdarlehens. Die Frist läuft nach dem Wortlaut ab der Leistung. Liegt nur sie über 50 Tagen, weil die Rechnung später kam, kann
 * es auch die unentgeltliche Stundung einer „bereits bestehenden Forderung“ sein (Nr. 3); das ist offen, und der Hinweis sagt es.
 */
export function zahlungsaufschubHinweis(r: { privatperson: boolean; rechnungsdatum: string; leistungstag: string; faellig: string }): string | null {
  if (!r.privatperson || r.rechnungsdatum < GILT_AB || !r.faellig) return null;
  const leistung = r.leistungstag || r.rechnungsdatum;
  if (r.faellig <= addDays(leistung, FREIE_TAGE)) return null;
  if (r.faellig <= addDays(r.rechnungsdatum, FREIE_TAGE))
    return `Fällig ${tage(leistung, r.faellig)} Tage nach der Leistung. Für Privatpersonen sind ${FREIE_TAGE} Tage ab der Leistung frei (§ 506 Abs. 1 Satz 2 Nr. 5 BGB). Ob das auch bei einer später geschriebenen Rechnung gilt, ist offen: Eine bestehende Forderung darfst du ohne Entgelt stunden (Nr. 3).`;
  return `Für Privatpersonen sind nach der Leistung höchstens ${FREIE_TAGE} Tage Zahlungsziel frei. Darüber gelten die Regeln für Verbraucherdarlehen: Pflichtangaben, Prüfung der Kreditwürdigkeit und Widerrufsrecht (§ 506 Abs. 1 BGB).`;
}
