import { gewinnanteile } from "../gbr.ts";
import { type BasisPoints, type Cents, roundHalfAwayFromZero } from "../money.ts";
import type { Kontenrahmen, PostingLine } from "../posting.ts";
import { type GesellschafterRolle, GESELLSCHAFTERKONTEN, type Kapitalkonto, VERWENDUNG, type Verwendungsart } from "./gesellschafterkonten.ts";

/*
 * Ergebnisverteilung einer Personengesellschaft. Ohne Vertrag gilt für alles der Schlüssel: vereinbarte Beteiligung, sonst
 * das Verhältnis der Beiträge, sonst Köpfe (§ 709 Abs. 3 BGB, § 120 Abs. 1 Satz 2 HGB in der Fassung des MoPeG, seit
 * 1. Januar 2024). Verträge stellen meist etwas voran: Zinsen auf das Kapital und feste Beträge je Gesellschafter.
 */

export interface Verteilungsregel {
  /** Zinssatz auf das Kapital zu Beginn des Jahres; 0 = keine Verzinsung */
  zins: BasisPoints;
  /** Festes Kapital (Kapitalkonto I) oder der ganze Kapitalanteil */
  zinsBasis: "fest" | "gesamt";
  /** Zinsen und feste Beträge nur, soweit der Gewinn reicht; sonst tragen alle den Rest als Verlust */
  nurAusGewinn: boolean;
  /** Konto für Gewinne je Rolle: Kapitalanteil (§ 120 Abs. 2 HGB) oder Darlehenskonto laut Vertrag */
  gewinnVollhafter: "variabel" | "darlehen";
  gewinnTeilhafter: "variabel" | "darlehen";
  /** Verluste der persönlich Haftenden auf ein eigenes Verlustvortragskonto statt vom Kapitalanteil */
  verlustkonto: boolean;
}

/** Gesetzliche Verteilung: allein nach dem Schlüssel, zu- und abgeschrieben am Kapitalanteil */
export const GESETZLICHE_VERTEILUNG: Verteilungsregel = {
  zins: 0,
  zinsBasis: "fest",
  nurAusGewinn: true,
  gewinnVollhafter: "variabel",
  gewinnTeilhafter: "variabel",
  verlustkonto: false,
};

export type VorabArt = Exclude<Verwendungsart, "verzinsung" | "rest">;
export const VORAB_ARTEN = ["taetigkeit", "haftung", "sonstig"] as const satisfies readonly VorabArt[];

export interface Vorab {
  partner: number;
  art: VorabArt;
  betrag: Cents;
}

export interface Beteiligter {
  partner: number;
  gewicht: number;
  /** Kapital, auf das Zinsen gerechnet werden; negatives verzinst nichts */
  zinskapital: Cents;
}

export interface Ergebnisanteil {
  partner: number;
  /** Beträge je Art; Verluste negativ */
  arten: Partial<Record<Verwendungsart, Cents>>;
  gesamt: Cents;
}

const summe = (betraege: readonly Cents[]) => betraege.reduce((s, b) => s + b, 0);

/** Kürzt Vorwegbeträge im selben Verhältnis auf das, was da ist */
const gekuerzt = (betraege: readonly Cents[], vorhanden: Cents): Cents[] => {
  const gesamt = summe(betraege);
  return gesamt <= vorhanden || gesamt === 0 ? [...betraege] : gewinnanteile(Math.max(0, vorhanden), betraege);
};

/** Verteilt das Ergebnis: Zinsen, dann feste Beträge, der Rest nach dem Schlüssel. Die Summe ist auf den Cent das Ergebnis. */
export function verteileErgebnis(ergebnis: Cents, beteiligte: readonly Beteiligter[], vorab: readonly Vorab[], regel: Verteilungsregel): Ergebnisanteil[] {
  const grenze = (rest: Cents) => (regel.nurAusGewinn ? rest : Number.MAX_SAFE_INTEGER);
  const zinsen = gekuerzt(
    beteiligte.map((b) => roundHalfAwayFromZero((Math.max(0, b.zinskapital) * regel.zins) / 10_000)),
    grenze(ergebnis),
  );
  const nachZinsen = ergebnis - summe(zinsen);
  const feste = gekuerzt(
    vorab.map((v) => v.betrag),
    grenze(nachZinsen),
  );
  const rest = gewinnanteile(
    nachZinsen - summe(feste),
    beteiligte.map((b) => b.gewicht),
  );
  return beteiligte.map((b, i) => {
    const arten: Ergebnisanteil["arten"] = {};
    const add = (art: Verwendungsart, betrag: Cents) => {
      if (betrag !== 0) arten[art] = (arten[art] ?? 0) + betrag;
    };
    add("verzinsung", zinsen[i] ?? 0);
    vorab.forEach((v, j) => {
      if (v.partner === b.partner) add(v.art, feste[j] ?? 0);
    });
    add("rest", rest[i] ?? 0);
    return { partner: b.partner, arten, gesamt: summe(Object.values(arten)) };
  });
}

/**
 * Konten, auf die ein Ergebnisanteil geht. Verluste eines Kommanditisten stehen auf seinem Verlustausgleichskonto; spätere
 * Gewinne füllen es zuerst wieder auf, vorher kann er keinen Gewinn verlangen (§ 169 Abs. 1 HGB). Dasselbe gilt für das
 * Verlustvortragskonto eines persönlich Haftenden, wenn der Vertrag eines vorsieht.
 */
export function ergebnisZiele(
  rolle: GesellschafterRolle,
  anteil: Cents,
  /** Offene Verluste auf dem Verlustkonto, positiv */
  offenerVerlust: Cents,
  regel: Verteilungsregel,
): Partial<Record<Kapitalkonto, Cents>> {
  if (anteil < 0) return { [rolle === "teilhafter" || regel.verlustkonto ? "verlust" : "variabel"]: anteil };
  const auffuellen = Math.min(anteil, Math.max(0, offenerVerlust));
  const konto = rolle === "teilhafter" ? regel.gewinnTeilhafter : regel.gewinnVollhafter;
  return { ...(auffuellen > 0 && { verlust: auffuellen }), ...(anteil > auffuellen && { [konto]: anteil - auffuellen }) };
}

/** Buchungszeilen für einen Gesellschafter: Ergebnisverwendung an „Anteil für Konto …“ */
export function verteilungsbuchung(
  kontenrahmen: Kontenrahmen,
  rolle: GesellschafterRolle,
  anteil: Ergebnisanteil,
  ziele: Partial<Record<Kapitalkonto, Cents>>,
): PostingLine[] {
  // Soll positiv; ein Betrag auf der anderen Seite dreht die Zeile
  const zeile = (account: string, soll: Cents): PostingLine => ({ account, debit: Math.max(soll, 0), credit: Math.max(-soll, 0), taxCode: null });
  const arten = Object.entries(anteil.arten) as [Verwendungsart, Cents][];
  const konten = Object.entries(ziele) as [Kapitalkonto, Cents][];
  return [
    ...arten.map(([art, betrag]) => zeile(VERWENDUNG[art][rolle], betrag)),
    ...konten.map(([konto, betrag]) => zeile(GESELLSCHAFTERKONTEN[kontenrahmen][rolle].anteil[konto], -betrag)),
  ].filter((z) => z.debit !== 0 || z.credit !== 0);
}
