import type { BasisPoints } from "./money.ts";

/*
 * Erlöse zu 0 % ohne Rechnung (ST-065): Lieferung und Installation von Photovoltaikanlagen (§ 12 Abs. 3 UStG), Kz 87 wie bei einer
 * Rechnung zu 0 %. Vom Bankkonto eine eigene Kategorie, weil „Erlöse“ zu 0 % die der Kleinunternehmer sind; bar ein Satz (bareinnahme.ts).
 */

export const NULLSATZ_KATEGORIE = {
  label: "Erlöse zu 0 % (Photovoltaik, § 12 Abs. 3 UStG)",
  hint: "Lieferung oder Installation einer Photovoltaikanlage samt Speicher an den Betreiber",
} as const;

/** Was die Kategorie verhindert; null = buchbar */
export function nullsatzFehler(steuersatz: BasisPoints, kleinunternehmer: boolean): string | null {
  if (kleinunternehmer) return "Als Kleinunternehmer buchst du auch Photovoltaik als „Erlöse“ ohne Steuer (§ 19 UStG).";
  return steuersatz === 0 ? null : "Erlöse nach § 12 Abs. 3 UStG haben den Steuersatz 0 %.";
}

/** Den Satz gibt es erst für Leistungen ab 2023; null = passt */
export function nullsatzTagFehler(tag: string): string | null {
  return tag < "2023-01-01" ? "Den Steuersatz 0 % für Photovoltaik gibt es erst seit dem 01.01.2023 (§ 12 Abs. 3 UStG)." : null;
}
