import type { BasisPoints, Cents } from "@haben/core";

/*
 * Belegbilder für DATEV Unternehmen online: `document.xml` (Verwaltungsdaten) und je Beleg eine Belegsatzdatei, Version 6.0.
 * https://developer.datev.de/de/file-format/details/datev-xml-interface-online
 * Maßgeblich sind die Schemas Document_v060.xsd und Belegverwaltung_online_ledger_import_v060.xsd: feste Reihenfolge der
 * Elemente, keine leeren Elemente, Dateinamen nur in ASCII.
 */

/** Was DATEV je Paket annimmt: höchstens 4999 Belege, 465 MB, empfohlen 100 MB, je Datei 20 MB */
export const DATEV_PAKET = { belege: 4999, mb: 465, mbEmpfohlen: 100, dateiMb: 20 } as const;

/** Dateiarten, die DATEV als Beleg annimmt und die es in OpenBuch gibt */
export const DATEV_BELEGFORMATE: ReadonlySet<string> = new Set(["pdf", "xml", "jpg", "jpeg", "png"]);

export type DatevRichtung = "eingang" | "ausgang";

/** Ablage in Belege online: Kategorie, Ordner, Register; je höchstens 30 Zeichen */
export type DatevAblage = readonly [kategorie: string, ordner: string, register: string];

export interface DatevDokument {
  /** Bleibt bei jedem Export gleich: DATEV legt eine schon bekannte GUID nicht noch einmal an */
  guid: string;
  /** Ohne Richtung kein Belegkreis, etwa bei einem Eigenbeleg */
  richtung: DatevRichtung | null;
  dateien: readonly string[];
  notiz?: string;
  ablage: DatevAblage;
  /**
   * Belegsatzdatei mit Rechnungsmonat (JJJJ-MM); ohne sie geht der Beleg in die Ablage (`archiv`), wenn der Buchungsstapel
   * ihn bucht, sonst in den Posteingang
   */
  belegsatz?: { datei: string; monat: string };
  archiv: boolean;
}

const ERSATZ: Record<string, string> = {
  "–": "-",
  "—": "-",
  "‑": "-",
  "„": "'",
  "“": "'",
  "”": "'",
  '"': "'",
  "‚": "'",
  "‘": "'",
  "’": "'",
  "…": "...",
  "•": "-",
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ı: "i",
  œ: "oe",
  Œ: "OE",
};
const ERLAUBT = /[a-zA-Z0-9§@€#|`´'^°%&\\*~:;.\-/+=_ ?$!{}[\],()<>\u0080-\u00ff\u4e00-\u9fff\uac00-\ud7af]/;

/** Nur Zeichen aus dem Zeichensatz der Schnittstelle; andere verlieren ihren Akzent oder werden zu „?“ */
export function datevText(value: string, hoechstens: number): string {
  const zeichen = [...value.normalize("NFC").replace(/\s+/g, " ").trim()].map((z) => {
    const ersetzt = ERSATZ[z] ?? z;
    if ([...ersetzt].every((e) => ERLAUBT.test(e))) return ersetzt;
    const ohneAkzent = z.normalize("NFKD").replace(/\p{M}/gu, "");
    return ohneAkzent && [...ohneAkzent].every((e) => ERLAUBT.test(e)) ? ohneAkzent : "?";
  });
  return zeichen.join("").slice(0, hoechstens).trim();
}

const ESCAPE: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" };
const esc = (value: string) => value.replace(/[<>&"']/g, (z) => ESCAPE[z]!);

const attribute = (werte: Record<string, string | null | undefined>) =>
  Object.entries(werte)
    .filter((eintrag): eintrag is [string, string] => Boolean(eintrag[1]))
    .map(([name, wert]) => ` ${name}="${esc(wert)}"`)
    .join("");

/** Leere Werte fallen weg: Elemente ohne Inhalt lehnt der Import ab */
const element = (name: string, wert: string | null | undefined) => (wert ? `<${name}>${esc(wert)}</${name}>` : "");

const XSI = "http://www.w3.org/2001/XMLSchema-instance";
const KOPF = '<?xml version="1.0" encoding="UTF-8"?>\n';

const ART = { eingang: "accountsPayableLedger", ausgang: "accountsReceivableLedger" } as const;
const ORDNER = { eingang: "Eingangsrechnungen", ausgang: "Ausgangsrechnungen" } as const;

function dokument({ guid, richtung, dateien, notiz, ablage, belegsatz, archiv }: DatevDokument): string {
  const ledger =
    belegsatz && richtung
      ? `<extension xsi:type="${ART[richtung]}" datafile="${esc(belegsatz.datei)}"><property value="${belegsatz.monat}" key="1"/><property value="${ORDNER[richtung]}" key="3"/></extension>`
      : "";
  const processID = ledger ? null : archiv ? "2" : "1";
  return [
    `<document${attribute({ guid: dateien.length > 0 ? guid.toUpperCase() : null, type: richtung && (richtung === "eingang" ? "1" : "2"), processID })}>`,
    element("keywords", notiz && datevText(notiz, 255)),
    ledger,
    ...dateien.map((name) => `<extension xsi:type="File" name="${esc(name)}"/>`),
    processID === "1" ? "" : `<repository>${ablage.map((name, i) => `<level id="${i + 1}" name="${esc(datevText(name, 30))}"/>`).join("")}</repository>`,
    "</document>",
  ].join("");
}

/** Zeitpunkt ohne Zone in deutscher Zeit, wie ihn das Schema verlangt */
const zeitpunkt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" });

export function datevDocumentXml(dokumente: readonly DatevDokument[], { erzeugt, beschreibung }: { erzeugt: Date; beschreibung: string }): string {
  const namensraum = "http://xml.datev.de/bedi/tps/document/v06.0";
  return [
    `${KOPF}<archive xmlns="${namensraum}" xmlns:xsi="${XSI}" xsi:schemaLocation="${namensraum} Document_v060.xsd" version="6.0" generatingSystem="OpenBuch">`,
    `<header>${element("date", zeitpunkt.format(erzeugt).replace(" ", "T"))}${element("description", datevText(beschreibung, 255))}</header>`,
    "<content>",
    ...dokumente.map(dokument),
    "</content></archive>",
  ].join("\n");
}

export interface DatevBelegsatzZeile {
  /** Brutto je Steuersatz und Konto, bei § 13b netto; Gutschriften negativ */
  betrag: Cents;
  konto: string | null;
  steuersatz: BasisPoints | null;
  kost1?: string | null | undefined;
  kost2?: string | null | undefined;
  buchungstext: string;
  hinweis?: string | null | undefined;
}

export interface DatevBelegsatz {
  richtung: DatevRichtung;
  /** JJJJ-MM-TT */
  datum: string;
  /** Schon bereinigt wie Belegfeld 1 (voucherField), nie leer */
  nummer: string;
  leistungsdatum: string | null;
  faellig: string | null;
  bezahltAm: string | null;
  partner: { name: string; ort: string | null; kundennummer: string | null; ustId: string | null; personenkonto: string | null };
  zeilen: readonly DatevBelegsatzZeile[];
}

const dezimal = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

function belegsatzZeile(satz: DatevBelegsatz, zeile: DatevBelegsatzZeile): string {
  const { partner, richtung } = satz;
  const eingang = richtung === "eingang";
  // Reihenfolge nach base, base1 und accountsPayableLedger/accountsReceivableLedger im Schema
  return [
    `<${ART[richtung]}>`,
    element("date", satz.datum),
    element("amount", dezimal(zeile.betrag)),
    // Das Schema lässt keine führende Null zu; 0420 und 420 sind in DATEV dasselbe Konto
    element("accountNo", zeile.konto && String(Number(zeile.konto))),
    element("costCategoryId", zeile.kost1),
    element("costCategoryId2", zeile.kost2),
    element("tax", zeile.steuersatz === null ? null : dezimal(zeile.steuersatz)),
    element("information", zeile.hinweis && datevText(zeile.hinweis, 120)),
    element("currencyCode", "EUR"),
    element("invoiceId", satz.nummer),
    element("bookingText", datevText(zeile.buchungstext, 60)),
    element("partyId", partner.kundennummer && datevText(partner.kundennummer, 15)),
    element("paidAt", satz.bezahltAm),
    element("vatId", partner.ustId?.replace(/[^0-9A-Za-z]/g, "").slice(0, 15)),
    element("dueDate", satz.faellig),
    element("bpAccountNo", partner.personenkonto),
    element("deliveryDate", satz.leistungsdatum),
    element(eingang ? "supplierName" : "customerName", datevText(partner.name, 50)),
    element(eingang ? "supplierCity" : "customerCity", partner.ort && datevText(partner.ort, 30)),
    `</${ART[richtung]}>`,
  ].join("");
}

/** Belegsatzdatei eines Belegs; null, wenn kein Betrag zum Buchen bleibt (das Schema lehnt 0,00 ab) */
export function datevBelegsatzXml(satz: DatevBelegsatz): string | null {
  const zeilen = satz.zeilen.filter((z) => z.betrag !== 0);
  if (zeilen.length === 0) return null;
  const namensraum = "http://xml.datev.de/bedi/tps/ledger/v060";
  const summe = zeilen.reduce((s, z) => s + z.betrag, 0);
  return [
    `${KOPF}<LedgerImport xmlns="${namensraum}" xmlns:xsi="${XSI}" xsi:schemaLocation="${namensraum} Belegverwaltung_online_ledger_import_v060.xsd" version="6.0" generator_info="OpenBuch" generating_system="OpenBuch" xml_data="Kopie nur zur Verbuchung berechtigt nicht zum Vorsteuerabzug">`,
    `<consolidate${attribute({
      consolidatedAmount: dezimal(summe),
      consolidatedDate: satz.datum,
      consolidatedInvoiceId: satz.nummer,
      consolidatedCurrencyCode: "EUR",
      consolidatedDeliveryDate: satz.leistungsdatum,
    })}>`,
    ...zeilen.map((z) => belegsatzZeile(satz, z)),
    "</consolidate></LedgerImport>",
  ].join("\n");
}

export interface PaketTeil {
  von: number;
  bis: number;
  bytes: number;
}

/** Teilt die Belege in ihrer Reihenfolge auf; ein einzelner größerer Beleg bekommt ein eigenes Paket */
export function datevPakete(groessen: readonly number[], hoechstens: number, belegeJePaket: number = DATEV_PAKET.belege): PaketTeil[] {
  const teile: PaketTeil[] = [];
  for (const [i, bytes] of groessen.entries()) {
    const letzter = teile.at(-1);
    if (!letzter || letzter.bytes + bytes > hoechstens || i - letzter.von >= belegeJePaket) teile.push({ von: i, bis: i + 1, bytes });
    else teile[teile.length - 1] = { von: letzter.von, bis: i + 1, bytes: letzter.bytes + bytes };
  }
  return teile;
}
