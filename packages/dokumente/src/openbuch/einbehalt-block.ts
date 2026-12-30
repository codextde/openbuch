import { onlyRetention, payableNow } from "../format.ts";
import type { Texts } from "../i18n.ts";
import type { InvoiceDocument } from "../types.ts";

/** Sicherheitseinbehalt unter dem Gesamtbetrag, im Block für die Umsatzsteuer in Euro: So drucken ihn alle Layouts, auch eigene. Beides zugleich gibt es nicht */
export function einbehaltBlock(doc: InvoiceDocument, t: Texts) {
  const { retention } = doc;
  if (!retention) return null;
  return {
    label: t.retention.title(retention.percent === null ? null : t.percent(retention.percent), t.date(retention.dueDate)),
    rows: onlyRetention(doc)
      ? [{ label: t.retention.amount, value: t.money(retention.amount) }]
      : [
          { label: t.retention.amount, value: `\u2212${t.money(retention.amount)}` },
          { label: t.retention.payNow, value: t.money(payableNow(doc)) },
        ],
  };
}
