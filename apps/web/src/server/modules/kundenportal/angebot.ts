import { alternativeMain, chosenLines, discountedLineAmount, discountFromColumns, quoteLineNumbers, recurrenceParts } from "@haben/core";
import { texts } from "@haben/dokumente";
import { desc, eq, inArray } from "drizzle-orm";
import type { PortalAngebot, PortalAntwort, PortalAuftrag, PortalKundenart, PortalPosition, PortalWahl } from "../../../lib/kundenportal.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { type LegalTextKind, quoteAnswers, quoteWithdrawals } from "../../db/openbuch/kundenportal.ts";
import { today } from "../../today.ts";
import { loadMailSettings } from "../mail/index.ts";
import { calcLines, type getQuote, orderCalculation, quoteStatus, recurringCalculation } from "../rechnungen/index.ts";
import { geltendeRechtstexte, type LegalText } from "./rechtstexte.ts";

/* Angebot im Kundenportal: was wählbar ist, was der Auftrag danach kostet und ob es sich noch beantworten lässt. */

export type AngebotDaten = NonNullable<Awaited<ReturnType<typeof getQuote>>>;
export type QuoteAnswer = typeof quoteAnswers.$inferSelect;
export type QuoteWithdrawal = typeof quoteWithdrawals.$inferSelect;

/** Zeilen mit Nummer wie auf dem Angebot und ihrem Betrag nach Positionsrabatt, im Preismodus des Angebots */
function zeilen({ quote, lines }: Pick<AngebotDaten, "quote" | "lines">): (PortalPosition & { position: number })[] {
  const nummern = quoteLineNumbers(lines.map((l) => l.kind));
  const t = texts(quote.language);
  return calcLines(lines).map((l, i) => ({
    position: l.position,
    nummer: nummern[i]!,
    text: l.description,
    detail: l.detail,
    menge: t.quantity(l.quantity, l.unit),
    betrag: l.hidePrice ? null : discountedLineAmount(l),
  }));
}

/** Der Auftrag nach der Auswahl, mit denselben Summen wie Rechnung und Auftragsbestätigung (quote-calculation.ts) */
export function auftrag(data: Pick<AngebotDaten, "quote" | "lines">, auswahl: number[]): PortalAuftrag {
  const { quote, lines } = data;
  const { totals, lineAmounts } = orderCalculation(quote, lines, auswahl);
  const gewaehlt = new Set(chosenLines(lines, auswahl).map((l) => l.position));
  const laufend = lines.filter((l) => l.recurring);
  const vorRabatt = lineAmounts.reduce((summe, betrag) => summe + betrag, 0);
  return {
    auswahl: [...auswahl].sort((a, b) => a - b),
    positionen: zeilen(data)
      .filter((z) => gewaehlt.has(z.position))
      .map(({ position: _, ...z }) => z),
    rabatt: discountFromColumns(quote.discountPercent, quote.discountAmount) ? vorRabatt - (quote.priceMode === "brutto" ? totals.gross : totals.net) : 0,
    netto: totals.net,
    steuer: totals.tax,
    gesamt: totals.gross,
    laufend:
      quote.recurrence && laufend.length > 0
        ? { gesamt: recurringCalculation(calcLines(laufend), quote.priceMode).totals.gross, ...laufzeit(quote, quote.recurrence) }
        : null,
  };
}

/** Gesamtbetrag und wiederkehrender Betrag eines Auftrags als Text; ohne einmalige Positionen steht nur der wiederkehrende da */
export function auftragSummen(quote: Pick<AngebotDaten["quote"], "language" | "currency">, stand: PortalAuftrag): { label: string; betrag: string }[] {
  const { money } = texts(quote.language, quote.currency);
  const gesamt = quote.language === "en" ? "Total" : "Gesamtbetrag";
  return [
    ...(stand.gesamt !== 0 || !stand.laufend ? [{ label: gesamt, betrag: money(stand.gesamt) }] : []),
    ...(stand.laufend ? [{ label: stand.laufend.titel, betrag: money(stand.laufend.gesamt) }] : []),
  ];
}

function laufzeit(quote: AngebotDaten["quote"], recurrence: string) {
  const t = texts(quote.language).recurring;
  const { weeks, months } = recurrenceParts(recurrence);
  const frist = quote.noticePeriod ? recurrenceParts(quote.noticePeriod) : null;
  return {
    titel: t.title(t.interval(weeks, months)),
    bedingungen: [quote.minTermMonths ? t.minTerm(quote.minTermMonths) : "", frist ? t.notice(frist.weeks, frist.months) : ""].filter(Boolean).join(", "),
  };
}

/** Wählbare Positionen: optionale für sich, Alternativen mit ihrer Hauptposition als Gruppe */
export function wahl(data: Pick<AngebotDaten, "quote" | "lines">): PortalWahl[] {
  const { lines } = data;
  const gruppen = new Set(lines.flatMap((l) => (l.kind === "alternative" ? [alternativeMain(lines, l.position)] : [])));
  return zeilen(data).flatMap((z, i) => {
    const { kind } = lines[i]!;
    const gruppe = kind === "alternative" ? alternativeMain(lines, z.position) : gruppen.has(z.position) ? z.position : null;
    return kind === null && gruppe === null ? [] : [{ ...z, gruppe }];
  });
}

/** Privat oder Unternehmen laut Kundenart auf dem Angebot, sonst am Kontakt; ungeklärt sagt es der Kunde */
export function kundenartOf({ quote, contact }: Pick<AngebotDaten, "quote" | "contact">): PortalKundenart | null {
  const art = quote.buyer?.kundenart ?? contact?.kundenart ?? "ungeklaert";
  return art === "ungeklaert" ? null : art === "privatperson" ? "privat" : "unternehmen";
}

export async function antworten(quoteId: string, q: Db | Tx = db): Promise<{ antwort: QuoteAnswer; widerrufe: QuoteWithdrawal[] }[]> {
  const rows = await q.select().from(quoteAnswers).where(eq(quoteAnswers.quoteId, quoteId)).orderBy(desc(quoteAnswers.createdAt));
  if (rows.length === 0) return [];
  const widerrufe = await q
    .select()
    .from(quoteWithdrawals)
    .where(
      inArray(
        quoteWithdrawals.answerId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(desc(quoteWithdrawals.createdAt));
  return rows.map((antwort) => ({ antwort, widerrufe: widerrufe.filter((w) => w.answerId === antwort.id) }));
}

/** Letzter online geschlossener Vertrag eines Verbrauchers; nur er hat die Funktion „Vertrag widerrufen“ (§ 356a Abs. 1 BGB) */
export const verbraucherVertrag = (alle: Awaited<ReturnType<typeof antworten>>) =>
  alle.find(({ antwort: a }) => a.channel === "online" && a.answer === "angenommen" && a.customerType === "privat") ?? null;

export interface Annehmbarkeit {
  offen: boolean;
  privat: boolean;
  unternehmen: boolean;
  /** Warum eine Privatperson online nicht annehmen kann, für den Inhaber */
  privatFehlt: "belehrung" | "mail" | null;
}

/**
 * Ob und von wem sich ein Angebot online annehmen lässt. Verbraucher nur mit Widerrufsbelehrung und einem Zugang für E-Mails: Ohne
 * sie fehlen die Belehrung vor der Bestellung (§ 312d BGB) und die Bestätigung danach (§§ 312f, 312i BGB).
 */
export function annehmbarkeit(
  data: Pick<AngebotDaten, "quote">,
  texte: Pick<Record<LegalTextKind, LegalText | null>, "widerruf">,
  mitMail: boolean,
): Annehmbarkeit {
  const offen = quoteStatus(data.quote, today()) === "offen";
  const privatFehlt = !texte.widerruf ? "belehrung" : mitMail ? null : "mail";
  return { offen, privat: offen && privatFehlt === null, unternehmen: offen, privatFehlt };
}

const alsAntwort = (a: QuoteAnswer): PortalAntwort => ({ art: a.answer, name: a.name, am: a.createdAt, weg: a.channel, pdf: a.sha256 !== null });

/**
 * Antwort, die zum Stand des Angebots gehört; hat der Inhaber sie von Hand geändert, zählt sein Stand. Nach einem Widerruf bleibt
 * die Annahme sichtbar, auf die er sich bezieht.
 */
export function geltendeAntwort(decision: string | null, alle: Awaited<ReturnType<typeof antworten>>): QuoteAnswer | null {
  if (!decision) return null;
  const vertrag = verbraucherVertrag(alle);
  if (decision === "abgelehnt" && vertrag?.widerrufe.some((w) => w.scope === "")) return vertrag.antwort;
  return alle.find(({ antwort: a }) => a.answer === decision)?.antwort ?? null;
}

export async function portalAngebot(data: AngebotDaten): Promise<PortalAngebot> {
  const [texte, alle, mail] = await Promise.all([geltendeRechtstexte(), antworten(data.quote.id), loadMailSettings()]);
  const kann = annehmbarkeit(data, texte, mail !== null);
  const antwort = geltendeAntwort(data.quote.decision, alle);
  const vertrag = verbraucherVertrag(alle);
  return {
    wahl: wahl(data),
    auftrag: auftrag(data, data.choices),
    preise: data.quote.priceMode,
    kundenart: kundenartOf(data),
    agb: texte.agb?.id ?? null,
    widerruf: texte.widerruf?.id ?? null,
    annehmbar: { privat: kann.privat, unternehmen: kann.unternehmen },
    ablehnbar: kann.offen,
    antwort: antwort && alsAntwort(antwort),
    widerrufbar: vertrag?.widerrufe.every((w) => w.scope !== "") ?? false,
    // Nach einer neuen Annahme, etwa vor Ort, gehört der frühere Widerruf nicht mehr zu dem, was die Seite zeigt
    widerrufen: vertrag && vertrag.antwort.id === antwort?.id ? vertrag.widerrufe.map((w) => ({ am: w.createdAt, umfang: w.scope })) : [],
  };
}
