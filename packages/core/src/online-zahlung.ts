import type { Cents } from "./money.ts";
import { fehlendeRaten, naechsteRate, type OffeneRate, summeOffen } from "./ratenzahlung.ts";
import type { SkontoZahlfrist } from "./skonto.ts";

/*
 * Ob und über welchen Betrag ein Kunde eine Rechnung online bezahlen kann. Die Umsatzsteuer und die Buchung ändert das nicht:
 * Bezahlt ist die Rechnung erst mit dem Umsatz im Konto des Zahlungsdienstleisters.
 */

/** Kleinste Zahlung in Euro bei Stripe (https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts), hier für alle Anbieter */
export const ONLINE_MINDESTBETRAG: Cents = 50;

export const ONLINE_HINDERNISSE = {
  keine_rechnung: "Online bezahlen lassen sich nur Rechnungen.",
  storniert: "Die Rechnung ist storniert.",
  abgetreten: "Die Forderung ist abgetreten; der Kunde zahlt an den Factor.",
  lastschrift: "Die Rechnung wird per Lastschrift eingezogen.",
  schon_bezahlt: "Die Rechnung ist als bereits bezahlt ausgestellt.",
  waehrung: "Online bezahlen lassen sich nur Rechnungen in Euro.",
  bezahlt: "Es ist nichts mehr offen.",
  einbehalt: "Offen ist nur noch der Sicherheitseinbehalt, und der ist noch nicht fällig.",
  zu_klein: "Online bezahlen geht ab 0,50 €.",
} as const;
export type OnlineHindernis = keyof typeof ONLINE_HINDERNISSE;

export interface OnlineRechnung {
  kind: string;
  storniert: boolean;
  abgetreten: boolean;
  paymentMethod: string;
  currency: string;
  gross: Cents;
  /** Was der Kunde schuldet: der offene Betrag nach offenen Korrekturen */
  offen: Cents;
  /** Teil davon, der als Sicherheitseinbehalt erst später fällig ist */
  einbehalt?: Cents;
}

export function onlineHindernis(r: OnlineRechnung): OnlineHindernis | null {
  if (r.kind !== "rechnung") return "keine_rechnung";
  if (r.storniert) return "storniert";
  if (r.abgetreten) return "abgetreten";
  if (r.paymentMethod === "lastschrift") return "lastschrift";
  if (r.paymentMethod !== "ueberweisung") return "schon_bezahlt";
  if (r.currency !== "EUR") return "waehrung";
  if (r.offen <= 0) return "bezahlt";
  const jetzt = r.offen - (r.einbehalt ?? 0);
  if (jetzt <= 0) return "einbehalt";
  return jetzt < ONLINE_MINDESTBETRAG ? "zu_klein" : null;
}

export interface OnlineZahlbetrag {
  betrag: Cents;
  /** Abgezogenes Skonto; nur auf den ganzen, noch ganz offenen Betrag */
  skonto: { abzug: Cents; bis: string } | null;
  /** Bei einer Ratenzahlung zahlt der Kunde, was davon fehlt, sonst die nächste Rate */
  raten: { von: number; nummern: number[] } | null;
}

export function onlineZahlbetrag(
  { offen, gross }: Pick<OnlineRechnung, "offen" | "gross">,
  { fristen, raten }: { fristen: readonly SkontoZahlfrist[]; raten: readonly OffeneRate[] | null },
  heute: string,
): OnlineZahlbetrag {
  if (raten) {
    const fehlend = fehlendeRaten(raten, heute);
    const naechste = naechsteRate(raten);
    const faellig = fehlend.length > 0 ? fehlend : naechste ? [naechste] : [];
    const betrag = summeOffen(faellig);
    // Unter dem kleinsten Betrag käme die Rate nie durch, dann geht der ganze Rest
    if (betrag >= ONLINE_MINDESTBETRAG) return { betrag, skonto: null, raten: { von: raten.length, nummern: faellig.map((r) => r.nr) } };
    return { betrag: offen, skonto: null, raten: null };
  }
  const beste =
    offen === gross ? fristen.filter((f) => heute <= f.paidBy && f.payable >= ONLINE_MINDESTBETRAG).toSorted((a, b) => b.amount - a.amount)[0] : undefined;
  return beste ? { betrag: beste.payable, skonto: { abzug: beste.amount, bis: beste.until }, raten: null } : { betrag: offen, skonto: null, raten: null };
}
