import {
  BEDINGUNG_PLATZHALTER,
  giltOhneRechnung,
  invoiceDueDate,
  nenntSkonto,
  placeholderNames,
  skontoStufeVon,
  sortSkonto,
  type Zahlungsbedingung,
} from "@haben/core";
import { fillBelegtextTemplate, type BelegtextSprache } from "./belegtexte.ts";
import { invoiceSkonto, paymentSentence } from "./format.ts";
import { texts, type Texts } from "./i18n.ts";
import type { InvoiceDocument } from "./types.ts";

/*
 * Satz einer Zahlungsbedingung auf dem Blatt. Im XML bleibt BT-20 der übliche Satz mit den Skontozeilen der XRechnung: Maschinen
 * lesen Fristen und Sätze, nicht den eigenen Wortlaut.
 */

type RechnungFuerSatz = Pick<InvoiceDocument, "kind" | "totals" | "issueDate" | "dueDate" | "skonto" | "language" | "currency">;

const eigenerSatz = (bedingung: Zahlungsbedingung, sprache: BelegtextSprache) => (sprache === "en" ? bedingung.textEn : bedingung.textDe).trim();

const TITEL = { de: "Zahlungsbedingungen", en: "Payment terms" } as const;

const NEUTRAL = {
  de: {
    ziel: (tage: number) =>
      tage === 0 ? "Zahlbar sofort nach Erhalt der Rechnung." : `Zahlbar innerhalb von ${tage === 1 ? "1 Tag" : `${tage} Tagen`} nach Rechnungsdatum.`,
    skonto: (stufen: string) => `Bei Zahlung ${stufen}.`,
    stufe: (tage: number, satz: string) => `innerhalb von ${tage === 1 ? "1 Tag" : `${tage} Tagen`} ${satz} Skonto`,
  },
  en: {
    ziel: (tage: number) =>
      tage === 0 ? "Payable immediately on receipt of the invoice." : `Payable within ${tage === 1 ? "1 day" : `${tage} days`} of the invoice date.`,
    skonto: (stufen: string) => `Cash discount: ${stufen}.`,
    stufe: (tage: number, satz: string) => `${satz} if paid within ${tage === 1 ? "1 day" : `${tage} days`}`,
  },
} as const;

function fristWerte(bedingung: Zahlungsbedingung, t: Texts): Record<string, string> {
  return {
    tage: String(bedingung.paymentTermDays),
    ...Object.fromEntries(
      sortSkonto(bedingung.skonto).flatMap((stufe, i) => {
        const endung = i === 0 ? "" : `_${i + 1}`;
        return [
          [`skonto_prozent${endung}`, t.percent(stufe.percent)],
          [`skonto_tage${endung}`, String(stufe.days)],
        ];
      }),
    ),
  };
}

/**
 * Eigener Satz statt der Bitte um Überweisung; nennt er sein Skonto selbst, entfallen die üblichen Skontosätze. Null ohne eigenen
 * Satz und wenn ihm ein Wert fehlt, etwa weil 2 % von 0,20 € nichts abziehen: Dann gilt der übliche.
 */
export function bedingungAufRechnung(
  doc: RechnungFuerSatz,
  bedingung: Zahlungsbedingung | null | undefined,
): Pick<InvoiceDocument, "paymentText" | "skontoTexts"> | null {
  const vorlage = bedingung && eigenerSatz(bedingung, doc.language ?? "de");
  if (!vorlage) return null;
  const t = texts(doc.language, doc.currency);
  const skonto = invoiceSkonto(doc);
  const werte = {
    ...fristWerte(bedingung, t),
    ...(doc.dueDate ? { faellig: t.date(doc.dueDate) } : {}),
    betrag: t.money(doc.totals.gross),
    ...Object.fromEntries(
      skonto.flatMap((stufe, i) => {
        const endung = i === 0 ? "" : `_${i + 1}`;
        return [
          [`skonto_faellig${endung}`, t.date(stufe.until)],
          [`skonto_betrag${endung}`, t.money(stufe.amount)],
          [`zu_zahlen${endung}`, t.money(stufe.payable)],
        ];
      }),
    ),
  };
  const fehlt = placeholderNames(vorlage).some((name) => name in BEDINGUNG_PLATZHALTER && !(name in werte));
  if (fehlt || placeholderNames(vorlage).some((name) => (skontoStufeVon(name) ?? 0) > skonto.length)) return null;
  return { paymentText: fillBelegtextTemplate(vorlage, werte), ...(nenntSkonto(vorlage) ? { skontoTexts: skonto.map(() => "") } : {}) };
}

/** Zeile auf Angebot und Auftragsbestätigung; Fälligkeit und Beträge gibt es dort nicht, ein Satz damit weicht dem neutralen */
export function bedingungAufAngebot(bedingung: Zahlungsbedingung, sprache: BelegtextSprache = "de"): string {
  const t = texts(sprache);
  const vorlage = eigenerSatz(bedingung, sprache);
  if (vorlage && giltOhneRechnung(vorlage)) return `${TITEL[sprache]}: ${fillBelegtextTemplate(vorlage, fristWerte(bedingung, t))}`;
  const n = NEUTRAL[sprache];
  const stufen = sortSkonto(bedingung.skonto).map((s) => n.stufe(s.days, t.percent(s.percent)));
  return [`${TITEL[sprache]}: ${n.ziel(bedingung.paymentTermDays)}`, ...(stufen.length > 0 ? [n.skonto(stufen.join(", "))] : [])].join(" ");
}

/** Beide Sätze für die Vorschau in der Oberfläche: eine Rechnung über 1.190 € vom genannten Tag */
export function bedingungBeispiel(bedingung: Zahlungsbedingung, sprache: BelegtextSprache, issueDate: string): { rechnung: string; angebot: string } {
  const doc = {
    kind: "rechnung" as const,
    totals: { net: 100_000, tax: 19_000, gross: 119_000, taxes: [] },
    issueDate,
    dueDate: invoiceDueDate(issueDate, bedingung.paymentTermDays, null),
    skonto: bedingung.skonto,
    language: sprache,
    currency: "EUR",
  };
  return {
    rechnung: paymentSentence({ ...doc, ...bedingungAufRechnung(doc, bedingung) }, texts(sprache)),
    angebot: bedingungAufAngebot(bedingung, sprache),
  };
}
