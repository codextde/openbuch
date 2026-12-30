import { asc, type Column, desc, sql } from "drizzle-orm";
import type { schema } from "../index.ts";

/** Text nach Zeichencode, damit die Reihenfolge nicht von der Sortierregel der Datenbank abhängt */
const nachCode = (spalte: Column) => sql`${spalte} collate "C"`;

/**
 * Feste Reihenfolge der Zeilen einer Buchung, nach ihrem Inhalt (#3437): Die Zeilen tragen keine Nummer, nur eine zufällige ID.
 * An der Reihenfolge hängt, welche von gleich hohen Zeilen den Rundungscent einer Teilzahlung bekommt (zahlungsStand) und auf
 * welche von mehreren Zeilen desselben Kontos eine Verrechnung geht (restNachVerrechnungen).
 *
 * Haben vor Soll: Eine Umbuchung zwischen „Umsatzsteuer“ und „nicht fällig“ hat zwei gleich hohe Zeilen, deren Konten in SKR03
 * und SKR04 umgekehrt liegen. Danach das höhere Konto: Bei Erlösen und Steuer gehört es in beiden Rahmen zum höheren Satz, der
 * auch in den Nebenbüchern vorn steht (paidTaxShares). Zeilen, die in allen Spalten gleich sind, sind austauschbar, ohne die ID.
 * Wer Journalzeilen selbst lädt und mit zahlungsAnteil aufteilt, sortiert ebenso, sonst liegt der Cent woanders als in der EÜR.
 */
export const zeilenfolge = (l: typeof schema.journalLines) => [
  asc(sql`${l.debit} > 0`),
  desc(nachCode(l.account)),
  asc(nachCode(l.taxCode)),
  asc(l.euerGruppierung),
  asc(nachCode(l.kost1)),
  asc(nachCode(l.kost2)),
  asc(l.debit),
  asc(l.credit),
];
