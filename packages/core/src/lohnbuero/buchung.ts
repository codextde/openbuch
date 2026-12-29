import { ACCOUNTS, type Kontenrahmen } from "../kontenplan.ts";
import { formatEuro, taxIncluded, type Cents } from "../money.ts";
import type { PostingLine } from "../posting.ts";
import type { Rechtsform } from "../rechtsform.ts";
import { lohnbueroArt, lohnbueroArtErlaubt, lohnbueroSeite, type LohnbueroArt } from "./arten.ts";

/*
 * Eine Lohnbuchung aus den Summen des Lohnbüros: Aufwand im Soll, was zu zahlen ist im Haben. Gebucht wird nur, wenn beide Seiten
 * auf den Cent gleich sind. Ein Betrag mit Minus steht auf der anderen Seite, etwa die Korrektur eines Vormonats.
 */

export interface LohnbueroZeile {
  art: LohnbueroArt;
  /** Betrag in Cent; negativ dreht die Seite. Bei Sachbezügen brutto */
  betrag: Cents;
  /** Wozu die Zeile gehört, etwa der Name der Krankenkasse */
  text?: string | null;
  /** Bruttowert des Umsatzes, wenn er vom Betrag abweicht (Elektrofahrzeug, steuerfreies Dienstrad) */
  ustBrutto?: Cents | null;
  kost1?: string | null;
  kost2?: string | null;
}

/** Höchster Betrag einer Zeile und einer Seite: Journal und Lohnbuchung führen Cent als 32-Bit-Zahl */
export const LOHNBUERO_HOECHSTBETRAG: Cents = 20_000_000_00;
const HOECHSTBETRAG_TEXT = "Höchstens 20.000.000 €.";

export interface LohnbueroFirma {
  kontenrahmen: Kontenrahmen;
  rechtsform: Rechtsform;
  kleinunternehmer: boolean;
}

export interface LohnbueroSummen {
  soll: Cents;
  haben: Cents;
  /** Soll − Haben; nur bei 0 ist die Buchung vollständig */
  differenz: Cents;
}

export function lohnbueroSummen(zeilen: readonly Pick<LohnbueroZeile, "art" | "betrag">[]): LohnbueroSummen {
  const summe = (seite: "soll" | "haben") => zeilen.filter((z) => lohnbueroSeite(z.art) === seite).reduce((s, z) => s + z.betrag, 0);
  const soll = summe("soll");
  const haben = summe("haben");
  return { soll, haben, differenz: soll - haben };
}

/** Umsatzsteuer in einer Zeile; 0 bei Zeilen ohne Umsatzsteuer */
export function lohnbueroUst(zeile: Pick<LohnbueroZeile, "art" | "betrag" | "ustBrutto">): Cents {
  const { ust } = lohnbueroArt(zeile.art);
  return ust ? taxIncluded(zeile.ustBrutto ?? zeile.betrag, ust) : 0;
}

export interface LohnbueroProblem {
  text: string;
  /** Index der Zeile; ohne Zeile betrifft es die ganze Buchung */
  zeile?: number;
  feld?: "art" | "betrag" | "ustBrutto";
}

function zeilenProbleme(z: LohnbueroZeile, zeile: number, firma: LohnbueroFirma): LohnbueroProblem[] {
  const info = lohnbueroArt(z.art);
  const probleme: LohnbueroProblem[] = [];
  if (!lohnbueroArtErlaubt(z.art, firma.rechtsform)) {
    probleme.push({ zeile, feld: "art", text: `${info.label} gibt es ${info.nur === "kapg" ? "nur in GmbH und UG" : "nur im Einzelunternehmen"}.` });
  }
  if (info.ust && firma.kleinunternehmer) {
    const { label } = lohnbueroArt("sachbezugKleinunternehmer");
    probleme.push({ zeile, feld: "art", text: `Als Kleinunternehmer berechnest du keine Umsatzsteuer. Nimm „${label}“.` });
  }
  if (info.ust === 0 && !firma.kleinunternehmer) {
    probleme.push({ zeile, feld: "art", text: "Diese Art gibt es nur für Kleinunternehmer. Nimm einen Sachbezug mit Umsatzsteuer." });
  }
  for (const feld of ["betrag", "ustBrutto"] as const) {
    if (Math.abs(z[feld] ?? 0) > LOHNBUERO_HOECHSTBETRAG) probleme.push({ zeile, feld, text: HOECHSTBETRAG_TEXT });
  }
  if (!Number.isSafeInteger(z.betrag) || (z.betrag === 0 && !z.ustBrutto)) probleme.push({ zeile, feld: "betrag", text: "Trage einen Betrag ein." });
  if (z.ustBrutto != null && info.ust === undefined)
    probleme.push({ zeile, feld: "ustBrutto", text: "Einen Wert für die Umsatzsteuer gibt es nur bei steuerbaren Sachbezügen." });
  return probleme;
}

/** Was der Buchung im Weg steht; leer = buchbar */
export function lohnbueroProbleme(zeilen: readonly LohnbueroZeile[], firma: LohnbueroFirma): LohnbueroProblem[] {
  if (zeilen.length === 0) return [{ text: "Trage mindestens eine Zeile mit Betrag ein." }];
  const probleme = zeilen.flatMap((z, i) => zeilenProbleme(z, i, firma));
  const { differenz } = lohnbueroSummen(zeilen);
  if (differenz !== 0) {
    const seite = differenz > 0 ? "Zu zahlen und einbehalten" : "Kosten";
    probleme.push({ text: `Unter „${seite}“ fehlen ${formatEuro(Math.abs(differenz))}. Buchen geht erst, wenn beide Seiten gleich sind.` });
  }
  // Ein Betrag mit Minus steht auf der anderen Seite; eine ausgeglichene Buchung hat auf jeder Seite die Hälfte aller Beträge
  if (probleme.length === 0 && zeilen.reduce((s, z) => s + Math.abs(z.betrag), 0) > 2 * LOHNBUERO_HOECHSTBETRAG) {
    probleme.push({ text: "Je Lohnbuchung gehen höchstens 20.000.000 €. Teile die Abrechnung auf." });
  }
  return probleme;
}

/** Zeile mit Betrag im Haben (negativ: im Soll) */
interface HabenZeile extends Pick<PostingLine, "account" | "taxCode" | "kost1" | "kost2"> {
  haben: Cents;
  basis: Cents;
}

const STEUERSCHLUESSEL = { 1900: "USt19", 700: "USt7", 0: "KU" } as const;

function habenZeilen(z: LohnbueroZeile, kontenrahmen: Kontenrahmen): HabenZeile[] {
  const info = lohnbueroArt(z.art);
  const haben = lohnbueroSeite(z.art) === "haben" ? z.betrag : -z.betrag;
  const kost = { kost1: z.kost1 ?? null, kost2: z.kost2 ?? null };
  if (info.ust === undefined) return [{ account: info[kontenrahmen], taxCode: null, haben, basis: 0, ...kost }];
  const steuer = lohnbueroUst(z);
  const taxCode = STEUERSCHLUESSEL[info.ust];
  const erloes: HabenZeile = { account: info[kontenrahmen], taxCode, haben: haben - steuer, basis: (z.ustBrutto ?? z.betrag) - steuer, ...kost };
  if (info.ust === 0) return [erloes];
  return [erloes, { account: ACCOUNTS[kontenrahmen].ust[info.ust], taxCode, haben: steuer, basis: 0, kost1: null, kost2: null }];
}

/**
 * Buchungszeilen, je Konto, Steuerschlüssel und Kostenstelle zusammengefasst. Die Bemessungsgrundlage steht nur an der Zeile,
 * wenn sie vom Betrag abweicht (journal-kennzahlen.ts). Setzt eine Buchung ohne Probleme voraus (lohnbueroProbleme).
 */
export function lohnbueroPosting(zeilen: readonly LohnbueroZeile[], kontenrahmen: Kontenrahmen): PostingLine[] {
  const summen = new Map<string, HabenZeile>();
  for (const z of zeilen.flatMap((zeile) => habenZeilen(zeile, kontenrahmen))) {
    const key = [z.account, z.taxCode, z.kost1, z.kost2].join("|");
    const vorhanden = summen.get(key);
    summen.set(key, vorhanden ? { ...vorhanden, haben: vorhanden.haben + z.haben, basis: vorhanden.basis + z.basis } : z);
  }
  const erloes = (z: HabenZeile) => z.taxCode !== null && !Object.values(ACCOUNTS[kontenrahmen].ust).includes(z.account as never);
  return [...summen.values()]
    .filter((z) => z.haben !== 0 || (erloes(z) && z.basis !== 0))
    .map((z) => ({
      account: z.account,
      debit: Math.max(-z.haben, 0),
      credit: Math.max(z.haben, 0),
      taxCode: z.taxCode,
      ...(erloes(z) && z.basis !== z.haben ? { basis: z.basis } : {}),
      kost1: z.kost1,
      kost2: z.kost2,
    }))
    .sort((a, b) => Number(a.debit === 0) - Number(b.debit === 0));
}

/** Gegenbuchung: Soll und Haben getauscht, die Bemessungsgrundlage mit umgekehrtem Vorzeichen */
export function lohnbueroStorno<Z extends Pick<PostingLine, "debit" | "credit" | "basis">>(zeilen: readonly Z[]): Z[] {
  return zeilen.map((z) => ({ ...z, debit: z.credit, credit: z.debit, basis: z.basis == null ? null : -z.basis }));
}
