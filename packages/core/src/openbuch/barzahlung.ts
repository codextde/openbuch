import { BARGELD_GRENZE, BARGELD_GRENZE_AB, bargeldGrenzeHinweis } from "../kasse-erweitert.ts";
import { zahlungsStand } from "../journal-euer-zahlung.ts";
import { kontoart } from "../ledger.ts";
import type { Cents } from "../money.ts";
import { istOffenerPostenKonto } from "../personenkonten.ts";
import { ACCOUNTS, type Kontenrahmen, type PostingLine, side } from "../posting.ts";
import { selbstGeschuldeteSteuerzeilen } from "../selbst-geschuldete-steuer.ts";
import { ERTRAGSTEUER_KONTEN } from "../ertragsteuer-konten.ts";
import { BARZAHLUNG_KONTO } from "./barzahlung-konto.ts";

/*
 * Bar über 10.000 € gezahlt: verboten für Zahlungen ab dem 10. Juli 2027 (Art. 80 Abs. 1, Art. 90 der Verordnung (EU) 2024/1624) und nicht
 * abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14, § 52 Abs. 6 EStG, BGBl. 2026 I Nr. 408). Maßgebend ist jede „Barzahlung“, nicht der Beleg: Erst nach
 * der Zahlung steht fest, was wegfällt. OpenBuch bucht deshalb am Beleg genau den bar gezahlten Aufwand um; Beleg, Zahlung und Vorsteuer
 * bleiben (§ 15 Abs. 1a UStG nennt nur § 4 Abs. 5 Satz 1 Nr. 1 bis 4 und 7 EStG).
 */

/** Ob eine Barzahlung an diesem Tag unter die Regel fällt; frühere Teile desselben Belegs zählen nicht mit */
export const barzahlungErfasst = (datum: string): boolean => datum >= BARGELD_GRENZE_AB;

export const ueberBargeldGrenze = (summe: Cents): boolean => Math.abs(summe) > BARGELD_GRENZE;

/** Betrag und die schon bar gezahlten Teile desselben Belegs; vor und nach dem Stichtag getrennt */
export const barSumme = (bisher: readonly { datum: string; betrag: Cents }[], datum: string, betrag: Cents): Cents =>
  bisher.filter((z) => barzahlungErfasst(z.datum) === barzahlungErfasst(datum)).reduce((s, z) => s + z.betrag, betrag);

export interface Barausgabe {
  /** Bar gezahlt auf denselben Beleg, diese Zahlung eingeschlossen */
  summe: Cents;
  datum: string;
  /** Anlagegut: bleibt in seiner Kategorie, umzubuchen ist nichts */
  anlage: boolean;
}

/** Hinweis an einer Barausgabe; null bis 10.000 € */
export function barausgabeHinweis({ summe, datum, anlage }: Barausgabe): string | null {
  const grenze = bargeldGrenzeHinweis(summe, datum);
  if (!grenze || !barzahlungErfasst(datum)) return grenze;
  return anlage
    ? `${grenze} Die Anschaffung bleibt eine Anlage. Ob ihre Abschreibung den Gewinn mindert, regelt das Gesetz nicht: Klär das mit deiner Steuerberatung.`
    : `${grenze} Die Ausgabe mindert den Gewinn nicht (§ 4 Abs. 5 Satz 1 Nr. 14 EStG): Buch sie am Beleg um.`;
}

type Anteil = Pick<PostingLine, "account"> & { kost1: string | null; kost2: string | null; betrag: Cents };

/** Beträge mit demselben Konto und denselben Kostenstellen zusammen; was sich aufhebt, fällt weg */
function zusammen(anteile: readonly Anteil[]): Anteil[] {
  const summen = new Map<string, Anteil>();
  for (const a of anteile) {
    const key = JSON.stringify([a.account, a.kost1, a.kost2]);
    summen.set(key, { ...a, betrag: (summen.get(key)?.betrag ?? 0) + a.betrag });
  }
  return [...summen.values()].filter((a) => a.betrag !== 0);
}

const anteil = (z: PostingLine, betrag: Cents): Anteil => ({ account: z.account, kost1: z.kost1 ?? null, kost2: z.kost2 ?? null, betrag });

/**
 * Umbuchung des Aufwands auf das Konto für nicht abziehbare Barzahlungen, bis `bezahlt` (alle erfassten Barzahlungen zusammen) gedeckt ist.
 * `zeilen` ist die Buchung des Belegs, `schon` sind die Zeilen der Umbuchungen, die schon gelten: Gebucht wird nur der Unterschied, damit
 * zusammen auf den Cent der Aufwand herauskommt, egal wie sich die Zahlungen teilen. Gerundet wie die Zahlung in der EÜR (zahlungsStand).
 * Anlagen, Privatentnahme und schon nicht abziehbare Konten bleiben stehen. `aufwand` löst eigene Konten auf.
 */
export function barzahlungUmbuchung(
  kontenrahmen: Kontenrahmen,
  zeilen: readonly PostingLine[],
  { brutto, bezahlt }: { brutto: Cents; bezahlt: Cents },
  schon: readonly PostingLine[] = [],
  aufwand: (account: string) => string = (account) => account,
): PostingLine[] {
  const ziel = BARZAHLUNG_KONTO[kontenrahmen];
  const ohne = zeilen.filter((z) => !istOffenerPostenKonto(kontenrahmen, z.account) && z.account !== ACCOUNTS[kontenrahmen].kasse);
  const selbstGeschuldet = selbstGeschuldeteSteuerzeilen(kontenrahmen, ohne);
  const schonNicht: readonly string[] = ERTRAGSTEUER_KONTEN[kontenrahmen].nichtAbziehbar;
  const stand = bezahlt === brutto ? ohne.map((z) => z.debit - z.credit) : zahlungsStand(kontenrahmen, ohne, -brutto, -bezahlt);
  const beweglich = (z: PostingLine, i: number) =>
    !selbstGeschuldet[i] && kontoart(kontenrahmen, aufwand(z.account)) === "aufwand" && !schonNicht.includes(aufwand(z.account));
  const offen = zusammen([
    ...ohne.flatMap((z, i) => (beweglich(z, i) ? [anteil(z, stand[i]!)] : [])),
    ...schon.filter((z) => z.account !== ziel).map((z) => anteil(z, z.debit - z.credit)),
  ]);
  const zeile = ({ betrag, account, ...kost }: Anteil, soll: boolean) => ({ ...side(account, betrag, soll, null), ...kost });
  return [...zusammen(offen.map((a) => ({ ...a, account: ziel }))).map((a) => zeile(a, true)), ...offen.map((a) => zeile(a, false))];
}
