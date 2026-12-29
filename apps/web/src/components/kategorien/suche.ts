import { type ExpenseCategory, KATEGORIE_STICHWORTE } from "@haben/core";

/**
 * Felder der Suche (#1438): erst die Bezeichnung mit der Nummer des Kontos dahinter („Telefon (6805)“), so steht ein genauer
 * Name vor Treffern über die Gruppe („Bewirtung“ vor „Werbung“, deren Gruppe „Werbung und Bewirtung“ heißt) und der
 * angezeigte Text findet seinen Eintrag wieder; dann die Gruppe, zuletzt Stichworte, die nicht im Namen stehen
 */
export function kategorieSuchfelder(label: string, gruppe: string, value?: string): string[] {
  return [label, gruppe, ...((value && Object.hasOwn(KATEGORIE_STICHWORTE, value) && KATEGORIE_STICHWORTE[value as ExpenseCategory]) || [])];
}
