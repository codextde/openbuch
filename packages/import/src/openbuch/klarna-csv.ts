import { type Cents, germanDay } from "@haben/core";
import { finish, requireAmount } from "../common.ts";
import { isBlankRow } from "../csv.ts";
import { StatementParseError } from "../errors.ts";
import { Columns } from "../table.ts";
import { parseDotAmount, parseGermanAmount } from "../text.ts";
import type { ParsedStatement } from "../types.ts";
import { type KlarnaZeile, klarnaAuszahlung, klarnaZeit } from "./klarna.ts";
import { pspLieferung } from "./psp-lieferung.ts";

/*
 * CSV-Bericht zu einer Auszahlung aus dem Klarna-Portal: oben eine Zeile mit den Summen, darunter die Bewegungen mit eigener
 * Kopfzeile. Spalten, Beispiele und Vorzeichen: https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/
 * Der „Report Configurator“ ändert Spalten, Trennzeichen und Schreibweise der Beträge; gelesen wird deshalb nach Namen.
 */

const istSumme = (c: Columns) => c.has("totalsettlementamount") && c.has("paymentreference");
const istListe = (c: Columns) => c.has("type") && c.has("amount") && c.has("postingcurrency") && (c.has("shortorderid") || c.has("orderid"));

/** Auch ein Bericht ohne Summen gehört Klarna; dafür gibt es eine eigene Meldung */
export const isKlarnaHeader = (c: Columns): boolean => istSumme(c) || istListe(c);

/** 1269.00 oder, umgestellt, 1.269,00 */
const betragAus = (roh: string, wo: string): Cents => requireAmount(roh.includes(",") ? parseGermanAmount(roh) : parseDotAmount(roh), roh, wo);

function zeitAus(roh: string, wo: string): string {
  if (!roh) return "";
  if (Number.isNaN(Date.parse(roh))) throw new StatementParseError(`Ungültiges Datum „${roh}“ (${wo}). Stell im Klarna-Portal das Datumsformat ISO 8601 ein.`);
  return klarnaZeit(roh);
}

export function parseKlarna(rows: string[][], headerRow: number): ParsedStatement {
  const kopf = new Columns(rows[headerRow]!);
  if (!istSumme(kopf))
    throw new StatementParseError(
      "Im Klarna-Bericht fehlen die Summen mit Auszahlung und Referenz. Lade im Klarna-Portal unter „Abrechnungen“ den CSV-Bericht zu einer Auszahlung herunter, mit der Zusammenfassung oben.",
    );
  const summen = rows[headerRow + 1] ?? [];
  const wert = (name: string) => kopf.getter(name)(summen);
  const cent = (name: string) => (wert(name) ? betragAus(wert(name), `Spalte ${name}`) : 0);
  const listenkopf = rows.findIndex((r, i) => i > headerRow + 1 && istListe(new Columns(r)));
  const c = listenkopf < 0 ? null : new Columns(rows[listenkopf]!);
  const steuerspalte = c !== null && c.has("taxamount", "vatamount");
  const zeile = (r: string[], i: number): KlarnaZeile => {
    const wo = `Zeile ${listenkopf + i + 2}`;
    const feld = (...namen: string[]) => c!.getter(...namen)(r);
    return {
      art: feld("type").toUpperCase(),
      einzelart: feld("detailedtype").toUpperCase(),
      betrag: betragAus(feld("amount"), wo),
      steuer: steuerspalte ? (feld("taxamount", "vatamount") ? betragAus(feld("taxamount", "vatamount"), wo) : 0) : null,
      bestellung: feld("orderid"),
      nummer: feld("merchantreference1") || feld("merchantreference2") || feld("shortorderid"),
      zeit: zeitAus(feld("capturedate"), wo),
    };
  };
  const zeit = zeitAus(wert("payoutdate"), "Spalte payout_date");
  if (!zeit) throw new StatementParseError("Im Klarna-Bericht fehlt der Tag der Auszahlung (payout_date).");
  const gelesen = klarnaAuszahlung({
    ...{
      referenz: wert("paymentreference"),
      zeit,
      waehrung: wert("settlementcurrency").toUpperCase(),
      abrechnung: wert("merchantsettlementtype").toUpperCase(),
    },
    ...{ auszahlung: cent("totalsettlementamount"), steuer: cent("totaltaxamount"), steuerErstattung: cent("totaltaxrefundamount") },
    ...{ einbehalten: cent("totalholdbackamount"), freigegeben: cent("totalreleaseamount"), verrechnet: cent("totalrepayamount") },
    zeilen: c === null ? [] : rows.slice(listenkopf + 1).flatMap((r, i) => (isBlankRow(r) ? [] : [zeile(r, i)])),
  });
  if ("grund" in gelesen) throw new StatementParseError(gelesen.grund);
  if ("ausgelassen" in gelesen) throw new StatementParseError(gelesen.ausgelassen);
  const tag = germanDay(new Date(zeit));
  // Dieselben Zeilen wie beim Abruf: Kommt eine Auszahlung über beide Wege, erkennt der Import sie wieder
  const { statement } = pspLieferung({
    ...{ provider: "klarna", name: "Klarna", accountId: wert("merchantid"), dateFrom: tag, dateTo: tag, fetchedAt: "", unklar: [] },
    bewegungen: gelesen.bewegungen,
  });
  return finish({ ...statement, format: "klarna-csv", warnings: gelesen.hinweis ? [gelesen.hinweis] : [] });
}
