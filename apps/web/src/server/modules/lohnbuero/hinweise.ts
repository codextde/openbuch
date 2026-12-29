import { addMonthsAnchored, formatEuro, kalenderjahr, LOHNBUERO_KONTEN, lohnbueroUst, monatsgrenzen, monatsname } from "@haben/core";
import { and, desc, eq, gte, inArray, isNotNull, lte, notExists, notInArray, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { lohnbuchungDateien, lohnbuchungen, lohnbuchungStornos } from "../../db/openbuch/lohnbuero.ts";
import { formatDate } from "../../../lib/format.ts";
import { periodReported } from "../buchhaltung/index.ts";
import type { Company } from "../stammdaten/index.ts";
import { type HinweisArt, type Lohnbuchung, monatsErster } from "./eingabe.ts";

/*
 * Was vor dem Buchen auffällt, aber richtig sein kann: ein zweiter Lauf im Monat, eigene Lohnabrechnungen aus Haben neben denen des
 * Büros, Lohn, der schon ohne Lohnbuchung als Ausgabe steht, eine abgegebene Voranmeldung. Der Mensch entscheidet.
 */

export interface Hinweis {
  art: HinweisArt;
  text: string;
}

const s = lohnbuchungStornos;

/** Bedingung: Die Buchung ist nicht storniert */
export const aktiv = (tx: Tx) => notExists(tx.select({ id: s.id }).from(s).where(eq(s.lohnbuchungId, lohnbuchungen.id)));

async function doppelt(tx: Tx, eingabe: Lohnbuchung, monat: string): Promise<string | null> {
  const ersetzt = eingabe.korrektur?.id;
  const andere = (
    await tx
      .select({ id: lohnbuchungen.id, bezeichnung: lohnbuchungen.bezeichnung })
      .from(lohnbuchungen)
      .where(and(eq(lohnbuchungen.monat, monatsErster(eingabe.monat)), aktiv(tx)))
  ).filter((b) => b.id !== ersetzt);
  if (andere.length === 0) return null;
  const namen = andere.flatMap((b) => (b.bezeichnung ? [`„${b.bezeichnung}“`] : [])).join(", ");
  const anzahl = andere.length === 1 ? "eine Lohnbuchung" : `${andere.length} Lohnbuchungen`;
  return `Für ${monat} gibt es schon ${anzahl}${namen && ` (${namen})`}. Buche nur weiter, wenn das ein weiterer Lauf ist, etwa eine Nachberechnung. Willst du die vorhandene ändern, öffne sie und nimm „Korrigieren“.`;
}

async function interneAbrechnungen(tx: Tx, jahr: number, monatNr: number, monat: string): Promise<string | null> {
  const p = schema.payslips;
  const c = schema.payslipCancellations;
  const zeilen = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.year, jahr), eq(p.month, monatNr), isNotNull(p.lockedAt), notExists(tx.select({ id: c.payslipId }).from(c).where(eq(c.payslipId, p.id)))));
  if (zeilen.length === 0) return null;
  const anzahl = zeilen.length === 1 ? "eine Lohnabrechnung" : `${zeilen.length} Lohnabrechnungen`;
  return `Für ${monat} hat Haben schon ${anzahl} festgeschrieben und gebucht. Buche hier nur Beschäftigte, die das Büro abrechnet.`;
}

/** Lohn, der im Monat ohne Lohnbuchung auf dem Gehaltskonto steht, etwa als Zahlung mit der Kategorie „loehneDirekt“ */
async function direktGebucht(tx: Tx, firma: Company, von: string, bis: string): Promise<string | null> {
  const konto = LOHNBUERO_KONTEN[firma.kontenrahmen].gehaelter;
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const [zeile] = await tx
    .select({ summe: sql<number>`coalesce(sum(${l.debit} - ${l.credit}), 0)`.mapWith(Number), letzte: sql<string | null>`max(${e.date})` })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(
      and(eq(e.kontenrahmen, firma.kontenrahmen), eq(l.account, konto), notInArray(e.sourceType, ["lohn", "lohnbuero"]), gte(e.date, von), lte(e.date, bis)),
    );
  if (!zeile?.letzte || zeile.summe === 0) return null;
  return `Auf Konto ${konto} stehen im selben Monat schon ${formatEuro(zeile.summe)} ohne Lohnbuchung (zuletzt am ${formatDate(zeile.letzte)}). Gehört das zu diesem Lohn, zählte er doppelt: Hebe die Buchung erst auf, etwa die Zuordnung in der Bank, und ordne die Zahlung danach als Lohn zu.`;
}

/**
 * Lohn ohne Lohnbuchung direkt als Ausgabe buchen geht nur, solange es für den Monat der Zahlung und den davor keine gibt; sonst
 * zählte er doppelt. null, wenn nichts dagegen spricht.
 */
export async function direktlohnFehler(tx: Tx, zahlung: string): Promise<string | null> {
  const monat = `${zahlung.slice(0, 7)}-01`;
  const [buchung] = await tx
    .select({ monat: lohnbuchungen.monat })
    .from(lohnbuchungen)
    .where(and(inArray(lohnbuchungen.monat, [monat, addMonthsAnchored(monat, -1, 1)]), aktiv(tx)))
    .orderBy(desc(lohnbuchungen.monat))
    .limit(1);
  if (!buchung) return null;
  const name = monatsname(kalenderjahr(buchung.monat), Number(buchung.monat.slice(5, 7)));
  return `Für ${name} gibt es eine Lohnbuchung. Buche die Zahlung als Lohn, Lohnsteuer oder SV-Beiträge, sonst zählt der Lohn doppelt.`;
}

export async function hinweiseVorDemBuchen(tx: Tx, eingabe: Lohnbuchung, firma: Company, hashes: readonly string[]): Promise<Hinweis[]> {
  const [jahr, monatNr] = eingabe.monat.split("-").map(Number) as [number, number];
  const monat = monatsname(jahr, monatNr);
  const { erster, letzter } = monatsgrenzen(jahr, monatNr);
  const mitUst = eingabe.zeilen.some((z) => lohnbueroUst(z) !== 0);
  const texte: [HinweisArt, string | null][] = [
    ["doppelt", await doppelt(tx, eingabe, monat)],
    ["intern", await interneAbrechnungen(tx, jahr, monatNr, monat)],
    ["direkt", await direktGebucht(tx, firma, erster, letzter)],
    [
      "gemeldet",
      mitUst && (await periodReported(tx, letzter))
        ? `Die Umsatzsteuer für ${monat} ist schon gemeldet. Die Sachbezüge ändern sie; gib danach eine berichtigte Voranmeldung ab.`
        : null,
    ],
    ["datei", (await schonAngehaengt(tx, hashes, eingabe.korrektur?.id)) ? "Diese Datei hängt schon an einer anderen Lohnbuchung." : null],
  ];
  return texte.flatMap(([art, text]) => (text ? [{ art, text }] : []));
}

async function schonAngehaengt(tx: Tx, hashes: readonly string[], ausser?: string): Promise<boolean> {
  if (hashes.length === 0) return false;
  const zeilen = await tx
    .select({ id: lohnbuchungen.id })
    .from(lohnbuchungDateien)
    .innerJoin(lohnbuchungen, eq(lohnbuchungen.id, lohnbuchungDateien.lohnbuchungId))
    .where(and(inArray(lohnbuchungDateien.sha256, [...hashes]), aktiv(tx)));
  return zeilen.some((z) => z.id !== ausser);
}
