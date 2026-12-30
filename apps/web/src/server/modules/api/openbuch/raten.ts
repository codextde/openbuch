import { naechsteRate } from "@haben/core";
import type { RatenStand } from "../../rechnungen/index.ts";

/** Ratenzahlung an einer Rechnung (installments): wie viele Raten es gibt und welche als nächste fällig ist */
export function ratenOut({ agreedOn, faelligLautRechnung, stand }: RatenStand) {
  const next = naechsteRate(stand);
  return {
    agreedOn,
    invoiceDueDate: faelligLautRechnung,
    count: stand.length,
    next: next ? { number: next.nr, dueDate: next.dueDate, open: next.open } : null,
  };
}
