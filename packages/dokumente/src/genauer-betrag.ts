import type { ExactPrice } from "@haben/core";
import type { Language } from "./i18n.ts";

/** Einzelpreis in Zehntausendsteln mit Währung und bis zu vier Nachkommastellen */
export function exactMoney(language: Language | undefined, currency: string) {
  const format = new Intl.NumberFormat(language === "en" ? "en-GB" : "de-DE", {
    style: "currency",
    currency,
    currencyDisplay: currency === "EUR" ? "symbol" : "code",
    maximumFractionDigits: 4,
  });
  return (exact: ExactPrice) => format.format(exact / 10_000).replace(/\s/g, "\u00a0");
}
