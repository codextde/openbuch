import type { Cents, Kontenrahmen, LohnbueroPosten } from "@haben/core";
import { suggestMapping, type ColumnMapping, type ImportField } from "../csv-import/mapping.ts";
import { readCsvTable, type CsvReadResult, type CsvRow, type CsvTable } from "../csv-import/read.ts";
import { parseDotAmount, parseGermanAmount } from "../text.ts";
import { lohnbueroPosten } from "./summen.ts";

/*
 * CSV eines Lohnprogramms: eine Zeile je Konto mit Soll und Haben, oder ein Betrag mit Kennzeichen S und H. Einen Standard gibt es
 * nicht, deshalb schlägt Haben die Spalten vor und der Mensch bestätigt sie.
 */

/** Die Kontoseite für sich: In „Haben EUR“ setzte der Build den Namen des Programms ein (apps/web/openbuch/marke.ts) */
const HABEN = "Haben";

export const LOHNBUERO_CSV_FELDER = [
  {
    key: "konto",
    label: "Konto",
    aliases: ["Konto", "Kto", "Kontonummer", "Konto-Nr.", "Konto Nr", "KtoNr", "Sachkonto", "FiBu-Konto", "Sollkonto", "Konto Soll"],
  },
  { key: "gegenkonto", label: "Gegenkonto", aliases: ["Gegenkonto", "Gegenkonto (ohne BU-Schlüssel)", "Habenkonto", `Konto ${HABEN}`, "GKto"] },
  {
    key: "bezeichnung",
    label: "Bezeichnung",
    aliases: ["Bezeichnung", "Kontobezeichnung", "Kontoname", "Text", "Buchungstext", "Lohnart", "Beschreibung", "Position", "Name"],
  },
  { key: "soll", label: "Soll", aliases: ["Soll", "Sollbetrag", "Betrag Soll", "Soll EUR", "Soll in EUR", "Soll €", "S"] },
  { key: "haben", label: "Haben", aliases: [HABEN, "Habenbetrag", `Betrag ${HABEN}`, `${HABEN} EUR`, `${HABEN} in EUR`, `${HABEN} €`, "H"] },
  { key: "betrag", label: "Betrag", aliases: ["Betrag", "Umsatz", "Umsatz (ohne Soll/Haben-Kz)", "Wert", "Summe", "Betrag EUR", "Betrag in EUR", "Betrag €"] },
  { key: "seite", label: "Soll oder Haben (S/H)", aliases: ["S/H", "SH", "Soll/Haben", "Soll/Haben-Kennzeichen", "Kennzeichen", "Seite"] },
  { key: "kost1", label: "Kostenstelle 1", aliases: ["KOST1", "Kostenstelle", "Kostenstelle 1", "KOST1 - Kostenstelle"] },
  { key: "kost2", label: "Kostenstelle 2", aliases: ["KOST2", "Kostenträger", "Kostenstelle 2", "KOST2 - Kostenstelle"] },
] as const satisfies readonly ImportField[];

export type LohnbueroCsvFeld = (typeof LOHNBUERO_CSV_FELDER)[number]["key"];

const KOPF_SUCHE = 15;
const betragAus = (wert: string): Cents | null => parseGermanAmount(wert) ?? parseDotAmount(wert);
const istBetrag = (wert: string) => /\d[.,]\d{2}\s*[SH-]?$/.test(wert.trim());
const erkannt = (cells: readonly string[]) => Object.values(suggestMapping(cells, LOHNBUERO_CSV_FELDER)).filter((i) => i !== null).length;

/**
 * Tabelle der Datei. Titelzeilen über der Kopfzeile (Firma, Zeitraum) fallen weg; ohne Kopfzeile heißen die Spalten „Spalte 1“,
 * „Spalte 2“ und so weiter.
 */
export function lohnbueroCsvTabelle(bytes: Uint8Array): CsvReadResult {
  const gelesen = readCsvTable(bytes, { encoding: "auto", delimiter: "auto" });
  if (!gelesen.ok) return gelesen;
  const zeilen: CsvRow[] = [{ line: 1, cells: gelesen.table.header }, ...gelesen.table.rows];
  const kopf = zeilen.slice(0, KOPF_SUCHE).findIndex((z) => erkannt(z.cells) >= 2);
  if (kopf >= 0) return { ok: true, table: { ...gelesen.table, header: zeilen[kopf]!.cells.map((c) => c.trim()), rows: zeilen.slice(kopf + 1) } };
  if (!zeilen[0]!.cells.some(istBetrag)) return gelesen;
  const breite = Math.max(...zeilen.map((z) => z.cells.length));
  return { ok: true, table: { ...gelesen.table, header: Array.from({ length: breite }, (_, i) => `Spalte ${i + 1}`), rows: zeilen } };
}

export const lohnbueroCsvVorschlag = (header: readonly string[]): ColumnMapping => suggestMapping(header, LOHNBUERO_CSV_FELDER);

/** Was an der Auswahl der Spalten noch fehlt; null, wenn sich die Datei damit lesen lässt */
export function lohnbueroCsvFehlt(mapping: ColumnMapping): string | null {
  const da = (feld: LohnbueroCsvFeld) => mapping[feld] != null;
  if (!da("konto") && !da("bezeichnung")) return "Wähle die Spalte mit dem Konto oder der Bezeichnung.";
  if (!da("betrag") && !da("soll") && !da("haben")) return "Wähle die Spalte mit dem Betrag oder die Spalten Soll und Haben.";
  return null;
}

/** Nur ganze Wörter: „Gesamtsozialversicherungsbeitrag“ ist ein Beitrag, keine Summe */
const SUMMENZEILE = /^(summen?|gesamt|gesamtsumme|zwischensumme|endsumme|total|saldo|kontrollsumme|übertrag)(?![\p{L}\d-])/iu;

/** Betrag einer Zeile als Soll − Haben; null = kein lesbarer Betrag */
function saldoAus(feld: (key: LohnbueroCsvFeld) => string, mapping: ColumnMapping): Cents | null {
  if (mapping.soll != null || mapping.haben != null) {
    const seiten = [feld("soll"), feld("haben")];
    if (seiten.every((s) => s === "")) return mapping.betrag == null ? 0 : betragMitSeite(feld);
    const [soll, haben] = seiten.map((s) => (s === "" ? 0 : betragAus(s)));
    return soll == null || haben == null ? null : soll - haben;
  }
  return betragMitSeite(feld);
}

function betragMitSeite(feld: (key: LohnbueroCsvFeld) => string): Cents | null {
  const roh = feld("betrag");
  if (roh === "") return 0;
  const angehaengt = /^(.*\d)\s*([SH])$/i.exec(roh);
  const seite = (feld("seite") || angehaengt?.[2] || "").trim().toLowerCase();
  const betrag = betragAus(angehaengt?.[1] ?? roh);
  if (betrag === null || (seite !== "" && !/^[sh]/.test(seite))) return null;
  return seite.startsWith("h") ? -betrag : betrag;
}

/** Sachkontenlänge über vier Stellen (41200, 41200000) auf die vier Stellen des Kontenrahmens kürzen, wenn es alle Konten betrifft */
function kuerzer(konten: readonly string[]): (konto: string) => string {
  const numerisch = konten.filter((k) => /^\d+$/.test(k));
  const kuerzbar = numerisch.length > 0 && numerisch.every((k) => /^\d{4}0{1,4}$/.test(k));
  return (konto) => (kuerzbar ? konto.replace(/^(\d{4})0+$/, "$1") : konto);
}

export function lohnbueroCsv(table: CsvTable, mapping: ColumnMapping, kontenrahmen: Kontenrahmen): { posten: LohnbueroPosten[]; hinweise: string[] } {
  const zelle = (row: CsvRow) => (key: LohnbueroCsvFeld) => {
    const index = mapping[key];
    return index == null ? "" : (row.cells[index] ?? "").trim();
  };
  const zeilen = table.rows.map((row) => ({ line: row.line, feld: zelle(row) })).filter(({ feld }) => feld("konto") !== "" || feld("bezeichnung") !== "");
  const summenText = ({ feld }: (typeof zeilen)[number]) => [feld("bezeichnung"), feld("konto")].find((wert) => SUMMENZEILE.test(wert));
  const summen = zeilen.flatMap((z) => summenText(z) ?? []);
  const ohneSummen = zeilen.filter((z) => summenText(z) === undefined);
  const kurz = kuerzer(ohneSummen.flatMap(({ feld }) => [feld("konto"), feld("gegenkonto")]).filter((k) => k !== ""));
  const unlesbar: number[] = [];
  const teile = ohneSummen.flatMap(({ line, feld }) => {
    const saldo = saldoAus(feld, mapping);
    if (saldo === null) {
      unlesbar.push(line);
      return [];
    }
    const teil = { bezeichnung: feld("bezeichnung") || null, kost1: feld("kost1") || null, kost2: feld("kost2") || null };
    const konto = { ...teil, konto: feld("konto") ? kurz(feld("konto")) : null, saldo };
    return feld("gegenkonto") ? [konto, { ...teil, konto: kurz(feld("gegenkonto")), saldo: -saldo }] : [konto];
  });
  const hinweise = [
    ...(unlesbar.length > 0
      ? [`Kein lesbarer Betrag in ${unlesbar.length === 1 ? "Zeile" : "den Zeilen"} ${unlesbar.join(", ")}; dort übernommen ist nichts.`]
      : []),
    ...(summen.length > 0 ? [`Als Summe übersprungen: ${[...new Set(summen)].map((wert) => `„${wert}“`).join(", ")}.`] : []),
  ];
  return { posten: lohnbueroPosten(teile, kontenrahmen), hinweise };
}
