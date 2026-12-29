import { z } from "zod/mini";
import { placeholderNames, type PlaceholderCatalog } from "./placeholders.ts";
import { MAX_SKONTO_STUFEN, skontoProblem, skontoStufenSchema, sortSkonto, type SkontoStufe } from "./skonto.ts";

/*
 * Zahlungsbedingungen mit Namen, etwa „30 Tage netto, 8 Tage 2 %“: Zahlungsziel, Skonto und ein eigener Satz je Sprache. Ein
 * Beleg hält fest, was er übernommen hat (Belegbedingung); wer die Bedingung später ändert, ändert keinen Beleg.
 */

export interface Zahlungsbedingung {
  name: string;
  paymentTermDays: number;
  skonto: SkontoStufe[];
  /** Eigener Satz mit Platzhaltern; leer = der übliche Satz */
  textDe: string;
  textEn: string;
}

/** Bedingung eines Belegs; ohne `id` nur für diesen Beleg eingegeben */
export interface Belegbedingung extends Zahlungsbedingung {
  id: string | null;
}

const stufenPlatzhalter = (stufe: number) => {
  const endung = stufe === 1 ? "" : `_${stufe}`;
  const group = `Skonto, ${stufe}. Stufe`;
  return {
    [`skonto_prozent${endung}`]: { label: "Satz", group },
    [`skonto_tage${endung}`]: { label: "Frist in Tagen", group },
    [`skonto_faellig${endung}`]: { label: "Letzter Tag der Frist", group, description: "nur auf Rechnungen" },
    [`skonto_betrag${endung}`]: { label: "Abzug", group, description: "nur auf Rechnungen" },
    [`zu_zahlen${endung}`]: { label: "Zu zahlen mit Abzug", group, description: "nur auf Rechnungen" },
  };
};

export const BEDINGUNG_PLATZHALTER: PlaceholderCatalog = {
  tage: { label: "Zahlungsziel in Tagen", group: "Rechnung" },
  faellig: { label: "Fälligkeit", group: "Rechnung", description: "nur auf Rechnungen" },
  betrag: { label: "Gesamtbetrag", group: "Rechnung", description: "nur auf Rechnungen" },
  ...Object.fromEntries(Array.from({ length: MAX_SKONTO_STUFEN }, (_, i) => Object.entries(stufenPlatzhalter(i + 1))).flat()),
};

/** Stufe, die ein Platzhalter meint: 1 für {skonto_prozent}, 2 für {skonto_prozent_2}; null, wenn er kein Skonto nennt */
export function skontoStufeVon(platzhalter: string): number | null {
  const match = /^(?:skonto_(?:prozent|tage|faellig|betrag)|zu_zahlen)(?:_([23]))?$/.exec(platzhalter);
  return match ? Number(match[1] ?? 1) : null;
}

/** Ob der Satz sein Skonto selbst nennt; sonst kommt der übliche Satz je Stufe dazu */
export const nenntSkonto = (text: string): boolean => placeholderNames(text).some((name) => skontoStufeVon(name) !== null);

/** Ob der Satz ohne Rechnung gilt: Angebot und Auftragsbestätigung haben weder Fälligkeit noch Zahlbetrag */
export const giltOhneRechnung = (text: string): boolean => placeholderNames(text).every((name) => /^(?:tage|skonto_(?:prozent|tage)(?:_[23])?)$/.test(name));

/** Was am eigenen Satz nicht stimmt, sonst null */
export function bedingungssatzProblem(text: string, stufen: number): string | null {
  const unbekannt = placeholderNames(text).find((name) => !(name in BEDINGUNG_PLATZHALTER));
  if (unbekannt) return `Den Platzhalter {${unbekannt}} gibt es hier nicht.`;
  const zuViel = placeholderNames(text).find((name) => (skontoStufeVon(name) ?? 0) > stufen);
  if (zuViel) return `{${zuViel}} braucht eine ${skontoStufeVon(zuViel)}. Skontostufe.`;
  if (/[{}]/.test(text.replace(/\{\w+\}/g, ""))) return "Eine geschweifte Klammer gehört zu keinem Platzhalter.";
  return null;
}

const satz = z.string().check(z.trim(), z.maxLength(400, "Der Satz hat höchstens 400 Zeichen"), z.regex(/^[^\n\r]*$/, "Der Satz steht in einer Zeile"));

export const zahlungsbedingungSchema = z
  .object({
    name: z.string().check(z.trim(), z.minLength(1, "Gib der Bedingung einen Namen"), z.maxLength(60, "Der Name hat höchstens 60 Zeichen")),
    paymentTermDays: z
      .int("Trag die Tage als ganze Zahl ein")
      .check(z.minimum(0, "Das Zahlungsziel beginnt bei 0 Tagen"), z.maximum(120, "Das Zahlungsziel hat höchstens 120 Tage")),
    skonto: skontoStufenSchema,
    textDe: satz,
    textEn: satz,
  })
  .check((ctx) => {
    const { skonto, paymentTermDays } = ctx.value;
    const melden = (path: string, message: string | null) => {
      if (message) ctx.issues.push({ code: "custom", input: ctx.value, path: [path], message });
    };
    melden("skonto", skontoProblem(skonto, paymentTermDays));
    melden("textDe", bedingungssatzProblem(ctx.value.textDe, skonto.length));
    melden("textEn", bedingungssatzProblem(ctx.value.textEn, skonto.length));
  });

/** Bedingung am Beleg; der Name fehlt, wenn sie nur für ihn gilt */
export const belegbedingungSchema = z.object({
  id: z.nullable(z.uuid()),
  name: z.string().check(z.maxLength(60)),
  paymentTermDays: z.int().check(z.minimum(0), z.maximum(120)),
  skonto: skontoStufenSchema,
  textDe: satz,
  textEn: satz,
});

type Ziel = { paymentTermDays: number; skonto: readonly SkontoStufe[] };

const alsText = ({ paymentTermDays, skonto }: Ziel) => JSON.stringify([paymentTermDays, sortSkonto(skonto).map((s) => [s.days, s.percent])]);

/** Ob Zahlungsziel und Skonto dieselben sind; sonst gilt die Bedingung für den Beleg nicht mehr und ihr Satz wäre falsch */
export const gleichesZiel = (a: Ziel, b: Ziel): boolean => alsText(a) === alsText(b);

/** Bedingung, solange Ziel und Skonto des Belegs noch ihre sind */
export function geltendeBedingung<T extends Zahlungsbedingung>(bedingung: T | null | undefined, ziel: Ziel): T | null {
  return bedingung && gleichesZiel(bedingung, ziel) ? bedingung : null;
}

/** Häufige Bedingungen zum Anlegen mit einem Klick */
export const BEDINGUNG_VORSCHLAEGE: readonly Zahlungsbedingung[] = [
  { name: "14 Tage ohne Abzug", paymentTermDays: 14, skonto: [], textDe: "", textEn: "" },
  { name: "30 Tage, 2 % bei Zahlung in 8 Tagen", paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }], textDe: "", textEn: "" },
  {
    name: "Sofort nach Erhalt",
    paymentTermDays: 0,
    skonto: [],
    textDe: "Der Betrag ist sofort nach Erhalt der Rechnung fällig.",
    textEn: "Payment is due immediately on receipt of the invoice.",
  },
  {
    name: "Vorkasse",
    paymentTermDays: 0,
    skonto: [],
    textDe: "Bitte zahlen Sie im Voraus. Wir beginnen, sobald das Geld eingegangen ist.",
    textEn: "Please pay in advance. We will start once your payment has arrived.",
  },
];
