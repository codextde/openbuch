import type { Cents } from "../money.ts";

export interface Verzugsrate {
  vereinbart: string;
  open: Cents;
  einbehalt?: boolean | undefined;
}

/**
 * Was sich in einer Mahnung ab wann verzinst; `dueDate` ist der letzte Tag vor dem Verzug. Eine vereinbarte Rate zählt ab ihrem Termin.
 * Die Teile einer Rechnung mit Sicherheitseinbehalt sind keine Raten: Für sie zählt der Verzug wie sonst, für den Einbehalt nie vor
 * seiner eigenen Fälligkeit.
 */
export const verzugsposten = ({ raten, dueDate, open }: { raten?: readonly Verzugsrate[] | undefined; dueDate: string; open: Cents }) =>
  raten?.map((r) => ({ seit: r.einbehalt && r.vereinbart < dueDate ? dueDate : r.vereinbart, open: r.open })) ?? [{ seit: dueDate, open }];

/** Wie viele vereinbarte Raten fehlen; undefined ohne Ratenzahlung, auch bei einem Sicherheitseinbehalt: Von Raten weiß dieser Kunde nichts */
export const zahlDerRaten = (raten: readonly { einbehalt?: boolean | undefined }[] | null | undefined): number | undefined =>
  raten?.[0] && !raten[0].einbehalt ? raten.length : undefined;

/** Bei mehreren Posten die Angabe, ab wann jeder sich verzinst; null bei einem */
export function zinsenJePosten(raten: readonly { einbehalt?: boolean | undefined }[] | null | undefined): string | null {
  if (!raten || raten.length < 2) return null;
  return raten[0]?.einbehalt ? "je Betrag ab Beginn des Verzugs" : "je Rate ab dem vereinbarten Termin";
}
