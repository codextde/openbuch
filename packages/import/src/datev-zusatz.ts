import { type BasisPoints, formatHundredths, isCustomRate, istPersonenkonto } from "@haben/core";

/*
 * Angaben im DATEV-Buchungsstapel über die Buchung hinaus: Verweis auf das Belegbild, Leistungsdatum, USt-IdNr. und
 * die Kontonummern der Kanzlei. Felder nach der Formatbeschreibung Buchungsstapel, Version 13:
 * https://developer.datev.de/de/file-format/details/datev-format/format-description/booking-batch
 */

export interface DatevKontenangaben {
  /** Feld 14 im Kopf, 4 bis 8; muss zur Einstellung des Mandats in DATEV passen */
  kontenlaenge?: number;
  /** Konto in OpenBuch → Konto bei der Steuerberatung; nur in der Datei, das Journal bleibt */
  konten?: ReadonlyMap<string, string>;
}

/** Trägt eine Buchung und jede Zeile, die der Stapel aus ihr macht */
export interface MitZusatz {
  zusatz?: DatevZusatz | undefined;
}

export interface DatevZusatz {
  /** GUID des Belegs aus dem Belegpaket (datev-belege.ts) */
  belegGuid?: string | null;
  /** JJJJ-MM-TT */
  leistungsdatum?: string | null;
  ustId?: string | null;
  /** Steuer eines anderen EU-Landes (One-Stop-Shop): Land und, wenn die Rechnung nur einen hat, ihr Satz */
  euLand?: string | null;
  euSatz?: BasisPoints | null;
  /** Eigener Buchungstext für die Kanzlei, statt des Texts im Journal */
  buchungstext?: string | null;
}

export const KONTENLAENGE_STANDARD = 4;
export const KONTENLAENGE_HOECHSTENS = 8;

export const kontenlaengeVon = ({ kontenlaenge }: DatevKontenangaben): number => kontenlaenge ?? KONTENLAENGE_STANDARD;

/**
 * Längere Sachkonten entstehen in DATEV durch Nullen am Ende (1200 → 120000); Personenkonten haben immer eine Stelle mehr
 * als Sachkonten (Felder 7 und 8).
 */
export function datevKonto(konto: string, angaben: DatevKontenangaben): string {
  const laenge = kontenlaengeVon(angaben);
  const nummer = angaben.konten?.get(konto) ?? konto;
  return nummer.padEnd(istPersonenkonto(konto) ? laenge + 1 : laenge, "0");
}

const ttmmjjjj = (iso: string) => iso.split("-").reverse().join("");

export const beleglink = (guid: string): string => `BEDI "${guid.toUpperCase()}"`;

/**
 * Felder 20, 40, 41, 115 und 116. Zum Leistungsdatum verlangt DATEV das „Datum Zuord. Steuerperiode“: Das ist der
 * Buchungstag, denn OpenBuch bucht an dem Tag, an dem die Steuer entsteht; so liegt sie in DATEV im selben Zeitraum. Im
 * zweiten Halbjahr 2020 bleibt das Leistungsdatum weg, DATEV rechnete sonst Schlüssel mit 16 und 5 % (Dok.-Nr. 1018040).
 */
export function zusatzFelder({ zusatz, date }: MitZusatz & { date: string }) {
  const tag = zusatz?.leistungsdatum;
  const mitTag = tag && !isCustomRate(1900, tag);
  const ustId = zusatz?.ustId
    ?.replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase()
    .slice(0, 15);
  // Griechenland heißt in DATEV wie in der USt-IdNr. EL
  const euLand = zusatz?.euLand === "GR" ? "EL" : zusatz?.euLand;
  return [
    ["Beleglink", zusatz?.belegGuid && inAnfuehrung(beleglink(zusatz.belegGuid))],
    ["EU-Mitgliedstaat u. UStID (Bestimmung)", (ustId || euLand) && inAnfuehrung((ustId || euLand)!)],
    ["EU-Steuersatz (Bestimmung)", zusatz?.euSatz && formatHundredths(zusatz.euSatz)],
    ["Leistungsdatum", mitTag && ttmmjjjj(tag)],
    ["Datum Zuord. Steuerperiode", mitTag && ttmmjjjj(date)],
  ] as const;
}

const inAnfuehrung = (wert: string) => `"${wert.replaceAll('"', '""')}"`;
