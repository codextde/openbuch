import { type Cents, germanDay } from "@haben/core";
import { finish, requireAmount } from "../common.ts";
import { isBlankRow } from "../csv.ts";
import { StatementParseError } from "../errors.ts";
import { Columns } from "../table.ts";
import { parseDotAmount, parseGermanAmount } from "../text.ts";
import type { ParsedStatement } from "../types.ts";
import { type KlarnaZeile, klarnaAuszahlung, klarnaKopfsumme, klarnaZeit } from "./klarna.ts";
import { pspLieferung } from "./psp-lieferung.ts";

/*
 * CSV-Bericht zu einer Auszahlung aus dem Klarna-Portal: oben eine Zeile mit den Summen, darunter die Bewegungen mit eigener
 * Kopfzeile. Spalten, Beispiele und Vorzeichen: https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/
 * Der „Report Configurator“ ändert Spalten, Trennzeichen und Schreibweise der Beträge; gelesen wird deshalb nach Namen.
 */

const istSumme = (c: Columns) => c.has("totalsettlementamount") && c.has("paymentreference");
const istListe = (c: Columns) => c.has("type") && c.has("amount") && c.has("postingcurrency") && (c.has("shortorderid") || c.has("orderid"));

/**
 * Höchstzahl der Zeilen eines Berichts. Er gehört zu einer Auszahlung und lässt sich nicht nach Zeiträumen teilen, die Schnittstelle
 * holt dieselben Zeilen seitenweise.
 */
export const KLARNA_ZEILEN = 100_000;

/** Auch ein Bericht ohne Summen gehört Klarna; dafür gibt es eine eigene Meldung */
export const isKlarnaHeader = (c: Columns): boolean => istSumme(c) || istListe(c);

/** 1269.00 oder, umgestellt, 1.269,00 */
const betragAus = (roh: string, wo: string): Cents => requireAmount(roh.includes(",") ? parseGermanAmount(roh) : parseDotAmount(roh), roh, wo);

function zeitAus(roh: string, wo: string): string {
  if (!roh) return "";
  if (Number.isNaN(Date.parse(roh))) throw new StatementParseError(`Ungültiges Datum „${roh}“ (${wo}). Stell im Klarna-Portal das Datumsformat ISO 8601 ein.`);
  return klarnaZeit(roh);
}

const zuVieleZeilen = (anzahl: number) =>
  `Der Klarna-Bericht enthält ${anzahl.toLocaleString("de-DE")} Zeilen, OpenBuch liest höchstens ${KLARNA_ZEILEN.toLocaleString("de-DE")} je Datei. Hol diese Auszahlung über die Schnittstelle: Verbinde Klarna unter „Einstellungen › Bank“.`;

/** Ohne diese Spalten sähe der Import eine Zeile nicht als dieselbe, wenn die Auszahlung auch über die Schnittstelle kommt */
function pruefeSpalten(c: Columns, mitSteuer: boolean) {
  const fehlt = [
    ...(c.has("orderid") ? [] : ["order_id"]),
    ...(c.has("capturedate") ? [] : ["capture_date"]),
    ...(!mitSteuer || c.has("taxamount", "vatamount") ? [] : ["tax_amount"]),
  ];
  if (fehlt.length === 0) return;
  const spalten = fehlt.map((s) => `„${s}“`).join(" und ");
  throw new StatementParseError(
    `Im Klarna-Bericht ${fehlt.length === 1 ? "fehlt die Spalte" : "fehlen die Spalten"} ${spalten}. Nimm sie im Klarna-Portal in den Bericht auf.`,
  );
}

function zeilenAus(c: Columns, rows: readonly string[][], ersteZeile: number, mitSteuer: boolean): KlarnaZeile[] {
  const [art, einzelart, betrag, bestellung, zeit] = [
    c.getter("type"),
    c.getter("detailedtype"),
    c.getter("amount"),
    c.getter("orderid"),
    c.getter("capturedate"),
  ];
  pruefeSpalten(c, mitSteuer && !rows.some((r) => art(r).toUpperCase() === "TAX"));
  const steuer = c.has("taxamount", "vatamount") ? c.getter("taxamount", "vatamount") : null;
  const nummern = ["merchantreference1", "merchantreference2", "shortorderid"].map((name) => c.getter(name));
  return rows.flatMap((r, i): KlarnaZeile[] => {
    if (isBlankRow(r)) return [];
    const wo = `Zeile ${ersteZeile + i}`;
    return [
      {
        ...{ art: art(r).toUpperCase(), einzelart: einzelart(r).toUpperCase(), betrag: betragAus(betrag(r), wo) },
        steuer: steuer && (steuer(r) ? betragAus(steuer(r), wo) : 0),
        ...{ bestellung: bestellung(r), nummer: nummern.map((n) => n(r)).find(Boolean) ?? "", zeit: zeitAus(zeit(r), wo) },
      },
    ];
  });
}

export function parseKlarna(rows: string[][], headerRow: number): ParsedStatement {
  const kopf = new Columns(rows[headerRow]!);
  if (!istSumme(kopf))
    throw new StatementParseError(
      "Im Klarna-Bericht fehlen die Summen mit Auszahlung und Referenz. Lade im Klarna-Portal unter „Abrechnungen“ den CSV-Bericht zu einer Auszahlung herunter, mit der Zusammenfassung oben.",
    );
  const summen = rows[headerRow + 1] ?? [];
  const wert = (name: string) => kopf.getter(name)(summen);
  /** `total_<name>_amount`; null, wenn der Bericht die Summe nicht nennt */
  const total = (name: string): Cents | null => {
    const spalte = `total${name.replaceAll("_", "")}amount`;
    return wert(spalte) ? betragAus(wert(spalte), `Spalte total_${name}_amount`) : null;
  };
  const listenkopf = rows.findIndex((r, i) => i > headerRow + 1 && istListe(new Columns(r)));
  const zeilen = listenkopf < 0 ? [] : rows.slice(listenkopf + 1);
  if (zeilen.length > KLARNA_ZEILEN) throw new StatementParseError(zuVieleZeilen(zeilen.length));
  const abrechnung = wert("merchantsettlementtype").toUpperCase();
  const zeit = zeitAus(wert("payoutdate"), "Spalte payout_date");
  if (!zeit) throw new StatementParseError("Im Klarna-Bericht fehlt der Tag der Auszahlung (payout_date).");
  const gelesen = klarnaAuszahlung({
    ...{ referenz: wert("paymentreference"), haendler: wert("merchantid"), zeit, waehrung: wert("settlementcurrency").toUpperCase(), abrechnung },
    ...{ auszahlung: total("settlement") ?? 0, steuer: total("tax") ?? 0, steuerErstattung: total("tax_refund") ?? 0 },
    ...{ einbehalten: total("holdback") ?? 0, freigegeben: total("release") ?? 0, verrechnet: total("repay") ?? 0 },
    kopfsumme: klarnaKopfsumme(abrechnung, total),
    zeilen: listenkopf < 0 ? [] : zeilenAus(new Columns(rows[listenkopf]!), zeilen, listenkopf + 2, (total("tax") ?? 0) !== 0 && abrechnung !== "GROSS"),
  });
  if ("grund" in gelesen) throw new StatementParseError(gelesen.grund);
  if ("ausgelassen" in gelesen) throw new StatementParseError(gelesen.ausgelassen);
  const tag = germanDay(new Date(zeit));
  // Dieselben Zeilen wie beim Abruf: Kommt eine Auszahlung über beide Wege, erkennt der Import sie wieder
  const { statement } = pspLieferung({
    ...{ provider: "klarna", name: "Klarna", accountId: wert("merchantid"), dateFrom: tag, dateTo: tag, fetchedAt: "", unklar: [] },
    bewegungen: gelesen.bewegungen,
  });
  return finish({
    ...{ ...statement, ...(wert("merchantid") ? { haendler: wert("merchantid") } : {}) },
    ...{ format: "klarna-csv", warnings: gelesen.hinweis ? [gelesen.hinweis] : [] },
  });
}
