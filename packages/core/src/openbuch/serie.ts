import { pricedAmount, unitPriceFields } from "../exact-price.ts";
import { KUNDENLINK_PLATZHALTER } from "../kundenlink.ts";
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

/** Ein Tag davor macht aus dem Monat ein festes Datum: „Vertrag vom 15. September 2026“, auch „15./16. September 2026“ */
const TAG_DAVOR = /\d\.\s*$/;

/** „Wartung November 2026“ wird zu „Wartung {zeitraum}“, damit die nächste Rechnung ihren eigenen Monat nennt; ein Datum bleibt */
export function zeitraumAlsPlatzhalter(text: string, zeitraum: Zeitraum | null): string {
  if (!zeitraum) return text;
  const muster = ["{zeitraum}", "{monat} {jahr}", "{quartal} {jahr}", "{quartal}/{jahr}"];
  return muster.reduce(
    (ergebnis, platzhalter) =>
      ergebnis.replaceAll(fillPlaceholders(platzhalter, zeitraum), (wert: string, stelle: number, ganzer: string) =>
        TAG_DAVOR.test(ganzer.slice(0, stelle)) && !/^\d/.test(wert) ? wert : platzhalter,
      ),
    text,
  );
}

const GEZEIGT = 80;
const gekuerzt = (zeile: string) => (zeile.length > GEZEIGT ? `${zeile.slice(0, GEZEIGT - 1)}…` : zeile);

/** Jede geänderte Zeile als Satz, damit niemand ein festes „seit September 2026“ übersieht, das künftig jeden Monat anders lautet */
export function ersetzungen(texte: readonly { vorher: string; nachher: string }[]): string[] {
  const zeilen = texte.flatMap(({ vorher, nachher }) => {
    const neu = nachher.split("\n");
    return vorher.split("\n").flatMap((alt, i) => (alt === neu[i] ? [] : [`Aus „${gekuerzt(alt.trim())}“ wird „${gekuerzt(neu[i]!.trim())}“.`]));
  });
  return [...new Set(zeilen)];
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

const ZAHLUNGSLINK = "{zahlungslink}";
const MIT_ZAHLUNGSLINK = /(^|\s)\{zahlungslink\}/;

/**
 * Ohne Zahlungslink, etwa bei Lastschrift, entfällt seine Zeile, und mit ihr eine davor, die ihn mit Doppelpunkt ankündigt: Die E-Mail
 * soll deshalb nicht liegen bleiben und keinen leeren Satz enthalten. Klebt er an anderem Text, etwa `<{zahlungslink}>`, bleibt die Zeile
 */
export function ohneZahlungszeile(text: string, { zahlungslink }: Readonly<Record<string, string>>): string {
  if (zahlungslink?.trim() || !text.includes(ZAHLUNGSLINK)) return text;
  const zeilen = text.split("\n");
  const angekuendigt = (i: number) => zeilen[i + 1]?.trim() === ZAHLUNGSLINK && zeilen[i]!.trimEnd().endsWith(":");
  return zeilen
    .filter((zeile, i) => !MIT_ZAHLUNGSLINK.test(zeile) && !angekuendigt(i))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/** Platzhalter einer E-Mail-Vorlage, die leer blieben; `{kundenlink}` setzt erst der Versand ein. Besteht der Text nur aus der Zahlungszeile, fehlt sie */
export function fehlendeWerte({ subject, body }: { subject: string; body: string }, werte: Readonly<Record<string, string>>): string[] {
  const ohne = ohneZahlungszeile(body, werte);
  return ohneWert(`${subject}\n${ohne.trim() ? ohne : body}`, { kundenlink: KUNDENLINK_PLATZHALTER, ...werte });
}
