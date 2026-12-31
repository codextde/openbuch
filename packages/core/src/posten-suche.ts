import type { MatchTransaction, OpenItem, Suggestion } from "./matching.ts";
import { daysBetween } from "./matching.ts";
import { compact } from "./matching-text.ts";
import type { Cents } from "./money.ts";
import { type CentRange, inCentRange, parseEuroSearchRange } from "./search-money.ts";

/* Offene Posten für einen Bankumsatz suchen und ordnen (Auswahl im Bankabgleich) */

/** Was die Auswahl neben dem offenen Betrag durchsucht und zeigt */
export interface PostenZusatz {
  /** Gesamtbetrag der Rechnung bzw. des Belegs mit dem Vorzeichen der Zahlung */
  gesamt: Cents | null;
}

export type GesuchterPosten<T extends OpenItem = OpenItem> = T & {
  /** Warum der Posten zum Umsatz passt; leer ohne Vorschlag */
  gruende: string[];
};

const faltung = (text: string) => text.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "");

/** Ein Wort der Suche: als Text, ohne Trennzeichen (Nummern) und, wenn es einer ist, als Betrag */
interface Suchwort {
  text: string;
  kompakt: string;
  betrag: CentRange | null;
}

export function suchworte(suche: string): Suchwort[] {
  return suche
    .replace(/[€]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((wort) => ({ text: faltung(wort), kompakt: compact(faltung(wort)), betrag: parseEuroSearchRange(wort.replace(/^[-−–+]/, "")) }));
}

/** Alle Texte eines Postens, nach denen gesucht wird: Nummer, Name, Bestellnummern, Verwendungszweck und Referenzen */
function postenTexte(item: OpenItem): string[] {
  return [
    item.number,
    item.partyName,
    ...(item.empfaenger ? [item.empfaenger] : []),
    ...(item.orderReferences ?? []),
    ...(item.paymentReference ? [item.paymentReference] : []),
    ...(item.references ?? []),
    ...(item.openCorrections ?? []).map((k) => k.number),
  ];
}

/** Jedes Wort muss passen, gleich wo: „Muster 1190“ findet die Rechnung an Muster über 1.190,00 € */
export function passtZurSuche(item: OpenItem & Partial<PostenZusatz>, worte: readonly Suchwort[]): boolean {
  if (worte.length === 0) return true;
  const texte = postenTexte(item).map(faltung);
  const kompakte = texte.map(compact);
  const betraege = [item.open, item.gesamt].flatMap((b) => (typeof b === "number" ? [Math.abs(b)] : []));
  return worte.every(
    ({ text, kompakt, betrag }) =>
      texte.some((t) => t.includes(text)) ||
      (kompakt.length >= 3 && kompakte.some((t) => t.includes(kompakt))) ||
      (betrag !== null && betraege.some((b) => inCentRange(betrag, b))),
  );
}

/**
 * Reihenfolge der Auswahl: zuerst, was der Abgleich vorschlägt, dann Posten über genau den offenen Betrag, danach die mit dem
 * nächsten Datum. Posten in Gegenrichtung (Gutschrift in einer Zahlung, Gebührenbeleg in einer Auszahlung) stehen nach
 * denen in der Richtung des Umsatzes.
 */
export function ordnePosten<T extends OpenItem>(
  tx: Pick<MatchTransaction, "amount" | "bookingDate">,
  items: readonly T[],
  vorschlaege: readonly Pick<Suggestion, "item" | "reasons">[],
): GesuchterPosten<T>[] {
  const rang = new Map(vorschlaege.map((v, i) => [`${v.item.type}:${v.item.id}`, { i, gruende: v.reasons }]));
  const zeilen = items.map((item) => {
    const vorschlag = rang.get(`${item.type}:${item.id}`);
    return {
      posten: { ...item, gruende: vorschlag?.gruende ?? [] },
      gegenrichtung: Math.sign(item.open) === Math.sign(tx.amount) ? 0 : 1,
      vorschlag: vorschlag?.i ?? Number.MAX_SAFE_INTEGER,
      exakt: item.open === tx.amount ? 0 : 1,
      tage: Math.abs(daysBetween(item.date, tx.bookingDate)),
    };
  });
  return zeilen.sort((a, b) => a.gegenrichtung - b.gegenrichtung || a.vorschlag - b.vorschlag || a.exakt - b.exakt || a.tage - b.tage).map((z) => z.posten);
}

export type Verteilungsstand = { art: "passt" } | { art: "zuViel"; betrag: Cents } | { art: "offen"; betrag: Cents };

/** Summe der Teile gegen den offenen Betrag des Umsatzes, beide mit dem Vorzeichen auf dem Konto */
export function verteilungsstand(summe: Cents, offen: Cents): Verteilungsstand {
  if (summe === offen) return { art: "passt" };
  const zuViel = Math.sign(offen) * (summe - offen);
  return zuViel > 0 ? { art: "zuViel", betrag: zuViel } : { art: "offen", betrag: -zuViel };
}

/**
 * Verteilt den Umsatz anteilig nach den offenen Beträgen. Posten in Gegenrichtung (Gutschrift) behalten ihren ganzen Betrag und
 * erhöhen, was für die übrigen bleibt. Jeder Teil bekommt höchstens seinen offenen Betrag, die Rundung geht centweise an die Teile mit dem größten
 * Rest (größter Rest, Hare-Niemeyer). Null, wenn schon alle offenen Beträge zusammen nicht über dem Umsatz liegen.
 */
export function anteiligVerteilen(offen: Cents, posten: readonly { open: Cents }[]): Cents[] | null {
  const richtung = Math.sign(offen);
  const gleich = posten.map((p) => Math.sign(p.open) === richtung);
  const gegen = posten.reduce((s, p, i) => s + (gleich[i] ? 0 : p.open), 0);
  const ziel = Math.abs(offen - gegen);
  const summe = posten.reduce((s, p, i) => s + (gleich[i] ? Math.abs(p.open) : 0), 0);
  if (summe <= ziel || summe === 0) return null;
  // BigInt: Offener Betrag mal Ziel übersteigt bei hohen Beträgen den sicheren Zahlenbereich
  const anteile = posten.map((p, i) => (gleich[i] ? BigInt(Math.abs(p.open)) * BigInt(ziel) : 0n));
  const ganz = anteile.map((a) => Number(a / BigInt(summe)));
  const fehlt = ziel - ganz.reduce((s, b) => s + b, 0);
  const plus = new Set(
    anteile
      .map((a, i) => ({ i, rest: Number(a % BigInt(summe)) }))
      .filter(({ i }) => gleich[i])
      .sort((a, b) => b.rest - a.rest || a.i - b.i)
      .slice(0, fehlt)
      .map(({ i }) => i),
  );
  return posten.map((p, i) => (gleich[i] ? richtung * (ganz[i]! + (plus.has(i) ? 1 : 0)) : p.open));
}
