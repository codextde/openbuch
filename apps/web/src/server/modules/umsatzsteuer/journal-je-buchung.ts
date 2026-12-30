import { IST_NACH_LEISTUNG, type JournalKennzahlen, leereJournalKennzahlen, periodRange, type VatPeriod } from "@haben/core";
import type { Db, Tx } from "../../db/index.ts";
import { invoiceTaxReader } from "../rechnungen/index.ts";
import { type Buchung, buchungenVonBis, summeDerBuchungen } from "./vat-journal.ts";

export interface BuchungMitKennzahlen extends Pick<Buchung, "id" | "sourceType" | "sourceId" | "tag"> {
  kennzahlen: JournalKennzahlen;
}

/**
 * Was jede Buchung eines Zeitraums zu den Kennzahlen beiträgt, mit derselben Schleife wie die Voranmeldung. Kz 43 und 48
 * ohne den Teil, den die Voranmeldung im Zeitraum der Leistung zählt (wie `kennzahlenJeKost1`): Der hängt an keiner Buchung.
 */
export async function kennzahlenJeBuchung(period: VatPeriod, q: Db | Tx): Promise<BuchungMitKennzahlen[]> {
  const versteuerung = await invoiceTaxReader(q).modeForYear(period.year);
  return (await buchungenVonBis(periodRange(period), versteuerung, q)).map((b) => {
    const { kennzahlenJeGruppe, zahlungsanteil, anzahlungsanteil, zahlungOhneAnzahlung } = summeDerBuchungen([b], () => 0);
    const kennzahlen = kennzahlenJeGruppe.get(0) ?? leereJournalKennzahlen();
    for (const feld of IST_NACH_LEISTUNG)
      kennzahlen[feld] -=
        versteuerung === "ist" ? (zahlungsanteil.get(0)?.[feld] ?? 0) : (anzahlungsanteil.get(0)?.[feld] ?? 0) + (zahlungOhneAnzahlung.get(0)?.[feld] ?? 0);
    return { id: b.id, sourceType: b.sourceType, sourceId: b.sourceId, tag: b.tag, kennzahlen };
  });
}
