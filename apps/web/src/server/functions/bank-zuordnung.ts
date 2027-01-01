import {
  type KontoArt,
  type Rechtsform,
  aufKontoAngeboten,
  direktBuchungenFuerKonto,
  directBookingLabel,
  direktKategorienFuerKonto,
  istOss,
  kalenderjahr,
  kategorienMitKonto,
  sphaerenAktiv,
} from "@haben/core";
import { db } from "../db/index.ts";
import {
  automatikAngebot,
  auszugZumUmsatz,
  ausZurueckgenommenem,
  dauerbelegReiheZu,
  kartenauszahlungZu,
  klaerungView,
  mitPostenauswahl,
  neutralizationView,
  offeneGebuehren,
  regelAngebot,
  type transactionDetail,
  vonHand,
} from "../modules/bank/index.ts";
import { offeneBelegeZumUmsatz } from "../modules/belege/index.ts";
import { ownAccountsOverview } from "../modules/eigene-konten/index.ts";
import { kleinunternehmerForMonth, ladeOssEinstellung, loadCompany } from "../modules/stammdaten/index.ts";
import { storePayoutView } from "../modules/stores/index.ts";
import { today } from "../today.ts";

/*
 * Auswahl für den Zuordnungsdialog im Bankabgleich: die Kategorien, die ohne Beleg gehen (#324), mit der Nummer
 * ihres Sachkontos, und die eigenen Aufwandskonten der Firma (#270). Die Aufwandskonten filtert das Feld.
 */
export async function zuordnungAuswahl(konto: KontoArt | null) {
  const company = await loadCompany();
  // Erlöse mit der Steuer des Ziellands erst, wenn der One-Stop-Shop eingetragen ist
  const { eintraege, registrierungen } = await ladeOssEinstellung();
  const oss = eintraege.length + registrierungen.length > 0;
  const kategorien = direktKategorienFuerKonto(konto, sphaerenAktiv(company)).filter((k) => oss || !istOss(k.value));
  return {
    kategorien: kategorienMitKonto(kategorien, company.kontenrahmen),
    ownAccounts: (await ownAccountsOverview()).accounts,
  };
}

async function gebuehrenAnsicht({ id, bookingDate }: { id: string; bookingDate: string }) {
  const gebuehren = await offeneGebuehren(id);
  if (!gebuehren) return null;
  const { monat, summe, steuer, zeilen } = gebuehren;
  const kleinunternehmer = await kleinunternehmerForMonth(kalenderjahr(bookingDate), Number(bookingDate.slice(5, 7)));
  return { monat, summe, steuer, anzahl: zeilen.length, kleinunternehmer };
}

/** Dieselben Details und kontobezogenen Buchungsarten beim ersten Laden und beim Wechsel des Umsatzes. */
export async function umsatzZuordnung(detail: Awaited<ReturnType<typeof transactionDetail>>, konto: KontoArt, rechtsform: Rechtsform) {
  return {
    detail: detail
      ? {
          ...(await mitPostenauswahl(detail)),
          neutralization: await neutralizationView(detail.transaction.id),
          storePayout: detail.duplicateReviews.every((review) => review.decision === "distinct") ? await storePayoutView(detail.transaction.id) : null,
          /** Bezug zu einem Umsatz aus der Klärung eines Konflikts im Abruf (#306) */
          klaerung: await klaerungView(detail.transaction.id),
          /** Von Hand eingetragen (#1867): Fundstelle und Storno */
          vonHand: await vonHand(detail.transaction.id),
          /** Kontoauszug als Datei, auf dem der Umsatz steht (#2546) */
          auszug: await auszugZumUmsatz(detail.transaction.id),
          /** Regelmäßige Abbuchung, zu der es noch keinen Dauerbeleg gibt (#4063) */
          abbuchungsreihe: await dauerbelegReiheZu(detail.transaction.id, today()),
          /** Zu diesem Umsatz hochgeladen und noch nicht gebucht */
          offeneBelege: detail.transaction.open === 0 ? [] : await offeneBelegeZumUmsatz(detail.transaction.id),
          /** Rechnung des Dienstleisters über alle offenen Gebühren des Monats */
          gebuehren: await gebuehrenAnsicht(detail.transaction),
          /** Aus einem zurückgenommenen Import oder dessen Gegenzeile: Die Verrechnung bleibt */
          zurueckgenommen: await ausZurueckgenommenem(db, detail.transaction.id),
          /** Kartenzahlungen aus der Kasse, die der Anbieter noch auszahlen muss */
          karten: await kartenauszahlungZu(detail.transaction),
          /** Mehrmals gleich gebucht und noch ohne eigene Regel */
          regelAngebot: await regelAngebot(detail),
          /** Mehrmals eindeutig von Hand zugeordnet, und die Automatik des Kontos ist aus */
          automatikAngebot: await automatikAngebot(detail),
        }
      : null,
    // Auf einem privaten Konto entfallen Angebote (#873), bei einem Zahlungsdienstleister bleiben die Gebühren (#2864)
    directKinds: direktBuchungenFuerKonto(rechtsform, konto).map((value) => ({ value, label: directBookingLabel(value, rechtsform) })),
    ueberzahlungAngeboten: aufKontoAngeboten("ueberzahlung", konto.purpose),
    ...(await zuordnungAuswahl(konto)),
  };
}
