import { kalenderjahr, type KundenDauer, zahlungsdauerKunde } from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { supplierDocuments } from "../belege/index.ts";
import { auftragsbestand, type Auftragsbestand, listInvoicesOfContact } from "../rechnungen/index.ts";
import { zahlungsdauern } from "./kunden.ts";

/*
 * Zahlen oben auf der Seite eines Kontakts (docs/kontakte.md › Kennzahlen): Umsatz und Ausgaben je Kalenderjahr netto,
 * offene und überfällige Rechnungen, Auftragsbestand und Zahlungsdauer. Alles aus Rechnungen und Belegen von hier; was aus dem
 * Archiv eines Umzugs dazukommt, zeigen die Listen darunter.
 */

interface Jahresvergleich {
  jahr: number;
  aktuell: number;
  vorjahr: number;
}

export interface KontaktKennzahlen {
  umsatz: Jahresvergleich;
  offen: { betrag: number; ueberfaellig: number; anzahlUeberfaellig: number };
  auftraege: Auftragsbestand;
  /** Aus den bezahlten Rechnungen seit Beginn des Vorjahres; null ohne eine */
  dauer: KundenDauer | null;
  ausgaben: Jahresvergleich;
}

const vergleich = (jahr: number, zeilen: readonly { datum: string; netto: number }[]): Jahresvergleich => {
  const summe = (j: number) => zeilen.filter((z) => kalenderjahr(z.datum) === j).reduce((s, z) => s + z.netto, 0);
  return { jahr, aktuell: summe(jahr), vorjahr: summe(jahr - 1) };
};

export async function kontaktKennzahlen(contactId: string, heute: string, q: Db | Tx = db): Promise<KontaktKennzahlen> {
  const jahr = kalenderjahr(heute);
  const [liste, belege, auftraege] = await Promise.all([
    listInvoicesOfContact(heute, contactId, q),
    supplierDocuments(contactId),
    auftragsbestand(contactId, q),
  ]);
  const rechnungen = liste.filter((r) => r.status === "final");
  const ueberfaellig = rechnungen.filter((r) => r.listStatus === "ueberfaellig");
  const bezahlt = rechnungen.filter((r) => r.kind === "rechnung" && r.listStatus === "bezahlt" && kalenderjahr(r.issueDate) >= jahr - 1);
  return {
    umsatz: vergleich(
      jahr,
      rechnungen.map((r) => ({ datum: r.issueDate, netto: r.net })),
    ),
    offen: {
      betrag: rechnungen.reduce((s, r) => s + r.open, 0),
      ueberfaellig: ueberfaellig.reduce((s, r) => s + r.open, 0),
      anzahlUeberfaellig: ueberfaellig.length,
    },
    auftraege,
    dauer: zahlungsdauerKunde([...(await zahlungsdauern(bezahlt, q)).values()]),
    ausgaben: vergleich(
      jahr,
      belege.filter((b) => !b.cancelledOn).map((b) => ({ datum: b.date, netto: b.net })),
    ),
  };
}
