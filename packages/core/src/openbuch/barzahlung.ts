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

/**
 * Umbuchung des Aufwands, den eine Zahlung über `betrag` deckt, auf das Konto für nicht abziehbare Barzahlungen. `zeilen` ist die Buchung
 * des Belegs, `bisher` was frühere erfasste Barzahlungen gedeckt haben. Gerundet wie die Zahlung in der EÜR (zahlungsStand), damit dort nichts
 * übrig bleibt. Anlagen, Privatentnahme und schon nicht abziehbare Konten bleiben stehen. `aufwand` löst eigene Konten auf.
 */
export function barzahlungUmbuchung(
  kontenrahmen: Kontenrahmen,
  zeilen: readonly PostingLine[],
  zahlung: { brutto: Cents; betrag: Cents; bisher: Cents },
  aufwand: (account: string) => string = (account) => account,
): PostingLine[] {
  const gegen = ACCOUNTS[kontenrahmen].kasse;
  const ohne = zeilen.filter((z) => !istOffenerPostenKonto(kontenrahmen, z.account) && z.account !== gegen);
  const selbstGeschuldet = selbstGeschuldeteSteuerzeilen(kontenrahmen, ohne);
  const schonNicht: readonly string[] = ERTRAGSTEUER_KONTEN[kontenrahmen].nichtAbziehbar;
  const voll = zahlung.bisher === 0 && zahlung.betrag === zahlung.brutto;
  const stand = (bezahlt: Cents) => zahlungsStand(kontenrahmen, ohne, -zahlung.brutto, -bezahlt);
  const danach = voll ? ohne.map((z) => z.debit - z.credit) : stand(zahlung.bisher + zahlung.betrag);
  const davor = voll || zahlung.bisher === 0 ? ohne.map(() => 0) : stand(zahlung.bisher);
  const anteile = ohne.flatMap((z, i) => {
    const konto = aufwand(z.account);
    const betrag = danach[i]! - davor[i]!;
    const beweglich = !selbstGeschuldet[i] && kontoart(kontenrahmen, konto) === "aufwand" && !schonNicht.includes(konto);
    return beweglich && betrag !== 0 ? [{ account: z.account, betrag, kost1: z.kost1 ?? null, kost2: z.kost2 ?? null }] : [];
  });
  // Je Kostenstelle eine Zeile auf dem Zielkonto
  const ziel = new Map<string, { kost1: string | null; kost2: string | null; betrag: Cents }>();
  for (const { kost1, kost2, betrag } of anteile) {
    const key = JSON.stringify([kost1, kost2]);
    ziel.set(key, { kost1, kost2, betrag: (ziel.get(key)?.betrag ?? 0) + betrag });
  }
  return [
    ...[...ziel.values()]
      .filter((z) => z.betrag !== 0)
      .map(({ betrag, ...kost }) => ({ ...side(BARZAHLUNG_KONTO[kontenrahmen], betrag, true, null), ...kost })),
    ...anteile.map(({ account, betrag, ...kost }) => ({ ...side(account, betrag, false, null), ...kost })),
  ];
}
