import { type ImportBatch, type KartenFrage, type PspBewegung, pspLieferung } from "@haben/import";
import type { Fenster, Lieferung } from "./adapter.ts";
import { frageStellen } from "./karten-stand.ts";

/* Lieferung eines Abrufs bei einem Kartenanbieter: die Umsätze oder, statt ihrer, die Rückfrage zur Richtung der Beträge */

export type KartenAbruf = Fenster & { accountId: string; now: Date };
interface Anbieter {
  provider: "pleo" | "pliant";
  name: string;
}
interface Gelesen {
  bewegungen: PspBewegung[];
  unklar: ImportBatch["unsupported"];
}

export function kartenLieferung(anbieter: Anbieter, { accountId, dateFrom, dateTo, now }: KartenAbruf, { bewegungen, unklar }: Gelesen) {
  const { batch, statement, eventOf } = pspLieferung({
    ...{ ...anbieter, accountId, dateFrom, dateTo, fetchedAt: now.toISOString(), bewegungen, unklar },
  });
  return {
    input: { batch, statement, eventOf },
    inhalt: statement.transactions,
    eintraege: bewegungen.length + unklar.length,
    hinweise: [],
    meldungen: [...new Set(unklar.map((u) => u.reason))],
    leer: batch.movements.length === 0 && unklar.length === 0,
  } satisfies Lieferung;
}

export const lieferungMitFrage = (
  anbieter: Anbieter,
  abruf: KartenAbruf,
  frage: KartenFrage,
  guthaben: { saldo: number | null; saldoAm: Date },
): Lieferung => ({
  ...kartenLieferung(anbieter, abruf, { bewegungen: [], unklar: [] }),
  hinweise: [
    `${frage.anlass ? `${frage.anlass} ` : ""}Bevor OpenBuch Umsätze übernimmt, sieh dir die Richtung der Beträge an und bestätige sie unter Einstellungen › Bank.`,
  ],
  rueckfrage: (actor) => frageStellen(actor, anbieter.provider, abruf.accountId, frage, guthaben),
});
