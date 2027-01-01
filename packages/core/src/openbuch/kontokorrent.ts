import type { Cents } from "../money.ts";

/*
 * Konto eines Kunden oder Lieferanten: Belege und Zahlungen nach Tag mit laufendem Saldo. Kein eigenes Hauptbuch, nur eine
 * andere Sicht auf die offenen Posten; Beträge aus unserer Sicht: im Soll (positiv), was der andere uns schuldet oder wir
 * ihm gezahlt haben, im Haben (negativ) das Umgekehrte.
 */

export type BewegungsArt = "beleg" | "zahlung" | "ausbuchung" | "verrechnung";

export interface KontoBewegung {
  id: string;
  datum: string;
  art: BewegungsArt;
  text: string;
  /** Nummer des Belegs, zu dem die Bewegung gehört */
  beleg: string;
  /** Vorgang, der sich ausgleicht: ein Beleg mit seinem Storno und seinen Zahlungen */
  vorgang: string;
  betrag: Cents;
}

export type KontoZeile<B extends KontoBewegung = KontoBewegung> = B & { saldo: Cents };

export interface Kontokorrent<B extends KontoBewegung = KontoBewegung> {
  anfang: Cents;
  zeilen: KontoZeile<B>[];
  soll: Cents;
  haben: Cents;
  ende: Cents;
}

const REIHENFOLGE: Record<BewegungsArt, number> = { beleg: 0, verrechnung: 1, ausbuchung: 2, zahlung: 3 };
const summe = (bewegungen: readonly KontoBewegung[]) => bewegungen.reduce((s, b) => s + b.betrag, 0);

/** Am selben Tag steht der Beleg vor seiner Zahlung */
export const nachTag = (a: KontoBewegung, b: KontoBewegung) =>
  a.datum.localeCompare(b.datum) ||
  REIHENFOLGE[a.art] - REIHENFOLGE[b.art] ||
  a.beleg.localeCompare(b.beleg, "de", { numeric: true }) ||
  a.id.localeCompare(b.id);

export function kontokorrent<B extends KontoBewegung>(bewegungen: readonly B[], { von, bis }: { von: string; bis: string }): Kontokorrent<B> {
  const anfang = summe(bewegungen.filter((b) => b.datum < von));
  const imZeitraum = bewegungen.filter((b) => b.datum >= von && b.datum <= bis).sort(nachTag);
  const zeilen: KontoZeile<B>[] = [];
  for (const bewegung of imZeitraum) zeilen.push({ ...bewegung, saldo: (zeilen.at(-1)?.saldo ?? anfang) + bewegung.betrag });
  return {
    anfang,
    zeilen,
    soll: summe(imZeitraum.filter((b) => b.betrag > 0)),
    haben: -summe(imZeitraum.filter((b) => b.betrag < 0)),
    ende: anfang + summe(imZeitraum),
  };
}

export interface OffenerVorgang {
  vorgang: string;
  beleg: string;
  datum: string;
  betrag: Cents;
  offen: Cents;
}

/** Vorgänge, die am Stichtag nicht ausgeglichen sind, nach Tag; ihre Summe ist der Saldo */
export function offeneVorgaenge(bewegungen: readonly KontoBewegung[], stichtag: string): OffenerVorgang[] {
  const je = new Map<string, KontoBewegung[]>();
  for (const b of bewegungen.filter(({ datum }) => datum <= stichtag).sort(nachTag)) je.set(b.vorgang, [...(je.get(b.vorgang) ?? []), b]);
  return [...je.values()].flatMap((vorgang) => {
    const offen = summe(vorgang);
    const erster = vorgang.find((b) => b.art === "beleg") ?? vorgang[0]!;
    return offen === 0 ? [] : [{ vorgang: erster.vorgang, beleg: erster.beleg, datum: erster.datum, betrag: erster.betrag, offen }];
  });
}

/**
 * Eine Buchung und ihre Aufhebung am selben Tag heben sich auf und stehen nicht im Konto; an verschiedenen Tagen bleiben
 * beide, damit der Saldo an jedem Tag dazwischen stimmt.
 */
export function ohneAufgehobene<B extends KontoBewegung & { hebtAuf: string | null }>(bewegungen: readonly B[]): B[] {
  const je = new Map(bewegungen.map((b) => [b.id, b]));
  const weg = new Set(bewegungen.flatMap((b) => (b.hebtAuf && je.get(b.hebtAuf)?.datum === b.datum ? [b.id, b.hebtAuf] : [])));
  return bewegungen.filter((b) => !weg.has(b.id));
}
