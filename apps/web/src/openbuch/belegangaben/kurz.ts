import { formatPercent, sortSkonto, type Zahlungsbedingung } from "@haben/core";

const tage = (anzahl: number) => (anzahl === 1 ? "1 Tag" : `${anzahl} Tage`);

/** Ziel und Skonto in einer Zeile: „30 Tage · 2 % in 8 Tagen“ */
export function zielKurz({ paymentTermDays, skonto }: Pick<Zahlungsbedingung, "paymentTermDays" | "skonto">): string {
  const ziel = paymentTermDays === 0 ? "Sofort fällig" : tage(paymentTermDays);
  return [ziel, ...sortSkonto(skonto).map((s) => `${formatPercent(s.percent)} in ${s.days === 1 ? "1 Tag" : `${s.days} Tagen`}`)].join(" · ");
}
