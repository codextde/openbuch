import { correctedTexts, type Texts } from "../i18n.ts";
import type { InvoiceDocument } from "../types.ts";

/** Zeile unter dem Titel: auf welche Rechnungen sich Storno oder Korrektur bezieht (§ 31 Abs. 5 UStDV) */
export function korrekturBezug({ corrects, concerns }: Pick<InvoiceDocument, "corrects" | "concerns">, t: Texts): string | null {
  if (corrects) return correctedTexts(t, corrects).reference(corrects.number, t.date(corrects.issueDate));
  return concerns?.length ? t.concerns(concerns.map(({ number, issueDate }) => ({ number, date: t.date(issueDate) }))) : null;
}
