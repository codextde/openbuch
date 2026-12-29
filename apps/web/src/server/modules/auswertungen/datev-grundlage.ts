import { addDays } from "@haben/core";
import { ledgerRange } from "../buchhaltung/index.ts";
import { type Company, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { DatevExportError } from "./datev-fehler.ts";
import { datevJournal } from "./datev-journal.ts";
import { ladeDatevKonten, ladeDatevOptionen } from "./datev-optionen.ts";
import { datevNachbuchungen } from "./datev-stand.ts";
import { datevZusaetze } from "./datev-zusatzangaben.ts";

/* Buchungen und Kopf eines DATEV-Stapels zum gewählten Zeitraum, mit den Einstellungen der Kanzlei (datev-optionen.ts) */

/** Was der Download außer dem Zeitraum festlegt */
export interface DatevWahl {
  /** Verweise auf die Bilder im Belegpaket füllen */
  belege?: boolean;
  /** Nur Buchungen, die nach dem letzten Export ihres Tages dazukamen (datev-stand.ts) */
  nachbuchungen?: boolean;
}

export async function grundlage(company: Company, year: number, now: Date, zeitraum?: string, wahl: DatevWahl = {}) {
  const einstellung = wirtschaftsjahrEinstellung(company);
  const { from: start, to: end } = ledgerRange(einstellung, year, zeitraum);
  if (wahl.nachbuchungen && !zeitraum?.startsWith("m")) throw new DatevExportError("Nachbuchungen gibt es nur je Monat.");
  // Ein Monat heißt nach seinem Kalendermonat, ein Quartal nach dem Wirtschaftsjahr, in dem es liegt
  const stamm = zeitraum?.startsWith("m") ? start.slice(0, 7) : zeitraum ? `${year}-Q${zeitraum.slice(1)}` : String(year);
  // DATEV Dok.-Nr. 1003221 (Felder 15/16): Datum vom/bis einschließlich; letzter Tag des Zeitraums ist der Vortag von `end`
  const dateTo = addDays(end, -1);
  const key = wahl.nachbuchungen ? `${stamm}-Nachbuchungen` : stamm;
  const { kontenrahmen, journal: alle } = await datevJournal(year, start, end, company.kontenrahmen);
  const nur = wahl.nachbuchungen ? new Set((await datevNachbuchungen(year, zeitraum)).map((b) => b.id)) : null;
  const gewaehlt = nur ? alle.filter((e) => nur.has(e.id)) : alle;
  if (nur && gewaehlt.length === 0) throw new DatevExportError("Seit dem letzten Export kam in diesem Monat nichts dazu.");
  const optionen = await ladeDatevOptionen();
  const zusaetze = await datevZusaetze(gewaehlt, { ...optionen, belege: wahl.belege ?? false });
  return {
    key,
    journal: gewaehlt.map((e) => ({ ...e, zusatz: zusaetze.get(e.sourceId) })),
    header: {
      // DATEV Dok.-Nr. 1003221 (Feld 13) WJ-Beginn: erster Tag des Wirtschaftsjahres, auch beim Export eines Monats
      fiscalYearStart: ledgerRange(einstellung, year).from,
      dateFrom: start,
      dateTo,
      description: `Haben ${stamm}${wahl.nachbuchungen ? " Nachbuchung" : ""}`,
      kontenrahmen,
      createdAt: now,
      kontenlaenge: optionen.kontenlaenge,
      konten: new Map((await ladeDatevKonten(kontenrahmen)).map((k) => [k.konto, k.ziel])),
    },
  };
}
