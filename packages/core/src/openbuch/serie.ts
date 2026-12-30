import { pricedAmount, unitPriceFields } from "../exact-price.ts";
import { MAIL_PLACEHOLDERS } from "../mail-templates.ts";
import { type BasisPoints, type Cents, roundHalfAwayFromZero } from "../money.ts";
import { placeholderNames, unknownPlaceholders } from "../placeholders.ts";
import { type Discount, type DiscountableLine, discountedLineAmount, distribute, splitDocumentDiscount } from "../rabatt.ts";
import { fillPlaceholders, invoiceServicePeriod, RECURRING_PLACEHOLDERS, type ServicePeriodMode } from "../recurring.ts";

/* Wiederkehrende Rechnung aus einer Rechnung und der Text ihrer E-Mail */

interface Zeitraum {
  from: string;
  to: string;
}

const RHYTHMEN = ["P1M", "P3M", "P1Y", "P6M", "P2M", "P1W", "P2W", "P4W"] as const;
const ZEITRAEUME: readonly ServicePeriodMode[] = ["laufend", "bis", "vorher", "folgend", "ab-termin", "bis-termin"];

/** Intervall und Leistungszeitraum, mit denen die Vorlage zu diesem Datum denselben Zeitraum ergäbe; sonst monatlich ab dem Rechnungsmonat */
export function serienrhythmus(issueDate: string, zeitraum: Zeitraum | null): { recurrence: string; servicePeriod: ServicePeriodMode } {
  if (!zeitraum) return { recurrence: "P1M", servicePeriod: "keiner" };
  for (const recurrence of RHYTHMEN) {
    const servicePeriod = ZEITRAEUME.find((modus) => {
      const p = invoiceServicePeriod(issueDate, recurrence, modus);
      return p?.from === zeitraum.from && p.to === zeitraum.to;
    });
    if (servicePeriod) return { recurrence, servicePeriod };
  }
  return { recurrence: "P1M", servicePeriod: "laufend" };
}

/** „Wartung November 2026“ wird zu „Wartung {zeitraum}“, damit die nächste Rechnung ihren eigenen Monat nennt */
export function zeitraumAlsPlatzhalter(text: string, zeitraum: Zeitraum | null): string {
  if (!zeitraum) return text;
  const muster = ["{zeitraum}", "{monat} {jahr}", "{quartal} {jahr}", "{quartal}/{jahr}"];
  return muster.reduce((ergebnis, platzhalter) => ergebnis.replaceAll(fillPlaceholders(platzhalter, zeitraum), platzhalter), text);
}

type Position = DiscountableLine & { taxRate: BasisPoints };

/**
 * Rabatte im Einzelpreis, denn die Vorlage kennt keine. Der Einzelpreis hat vier Nachkommastellen; geht der Zeilenbetrag damit nicht
 * auf den Cent auf, steht der Unterschied in `abweichung`.
 */
export function rabattImPreis<L extends Position>(lines: readonly L[], discount: Discount | null): { lines: Omit<L, "discount">[]; abweichung: Cents } {
  const betraege = lines.map(discountedLineAmount);
  const abzuege = splitDocumentDiscount([...lines], discount);
  const ziel = [...betraege];
  for (const [satz, abzug] of abzuege) {
    const stellen = lines.flatMap((line, i) => (line.taxRate === satz ? [i] : []));
    distribute(
      abzug,
      stellen.map((i) => betraege[i]!),
    ).forEach((anteil, n) => {
      ziel[stellen[n]!] = betraege[stellen[n]!]! - anteil;
    });
  }
  const neu = lines.map(({ discount: _, ...line }, i) =>
    pricedAmount(line.quantity, line) === ziel[i] || line.quantity === 0
      ? line
      : { ...line, ...unitPriceFields(roundHalfAwayFromZero((ziel[i]! * 100_000) / line.quantity)) },
  );
  const abweichung = neu.reduce((summe, line, i) => summe + pricedAmount(line.quantity, line) - ziel[i]!, 0);
  return { lines: neu, abweichung };
}

/** Eigener Text der E-Mail an der Vorlage: die Platzhalter der Rechnungsmail und die für den Zeitraum */
export const SERIENMAIL_PLATZHALTER = { ...MAIL_PLACEHOLDERS.rechnung, ...RECURRING_PLACEHOLDERS };

/** Fehler im eigenen Text der E-Mail je Feld, im Browser und beim Speichern */
export function serienmailFehler({ subject, body }: { subject: string; body: string }): { mailSubject: string | null; mailBody: string | null } {
  const unbekannt = (text: string) => {
    const namen = unknownPlaceholders(text, Object.keys(SERIENMAIL_PLATZHALTER));
    return namen.length > 0 ? `${platzhalterListe(namen)} gibt es in der E-Mail nicht.` : null;
  };
  return {
    mailSubject: subject.trim() ? unbekannt(subject) : "Betreff der E-Mail fehlt.",
    mailBody: body.trim() ? unbekannt(body) : "Text der E-Mail fehlt.",
  };
}

/** „{gueltig} und {stufe}“ */
export const platzhalterListe = (namen: readonly string[]): string => new Intl.ListFormat("de").format(namen.map((name) => `{${name}}`));

/** Dürfen leer sein: ein Satzteil mit eigenem Komma, der bei Lastschrift entfällt, und der Absendername, den nicht jeder einträgt */
const DARF_FEHLEN = new Set(["zahlbar", "absender"]);

/** Platzhalter im Text, für die es keinen Wert gibt oder die niemand kennt; damit geht keine E-Mail von selbst hinaus */
export const ohneWert = (text: string, werte: Readonly<Record<string, string>>): string[] => [
  ...new Set(placeholderNames(text).filter((name) => !werte[name]?.trim() && !(name in werte && DARF_FEHLEN.has(name)))),
];
