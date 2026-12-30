import { strToU8, zipSync } from "fflate";

/*
 * Eine Tabelle als Excel-Datei (Office Open XML, ECMA-376): ein Blatt mit fester Kopfzeile, Beträgen als Zahl und Tagen als Datum, damit
 * man darin rechnen und filtern kann. Mehr braucht ein Export nicht, deshalb ohne Bibliothek.
 */

/** Cent, ein Tag JJJJ-MM-TT oder Text */
export type XlsxSpalte = { titel: string; art: "text" | "betrag" | "datum"; breite: number };
export type XlsxWert = string | number | null;

const xml = (text: string) =>
  text
    // XML 1.0 kennt die meisten Steuerzeichen nicht; Excel öffnete die Datei sonst nicht
    // biome-ignore lint/suspicious/noControlCharactersInRegex: genau diese Zeichen müssen weg
    .replaceAll(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Tage seit dem 30.12.1899, wie Excel ein Datum speichert */
const serienzahl = (tag: string) => Date.parse(`${tag}T00:00:00Z`) / 86_400_000 + 25_569;

const spaltenname = (index: number): string => (index < 26 ? "" : spaltenname(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

const STIL = { text: 0, betrag: 1, datum: 2 } as const;
const KOPF_STIL = 3;

function zelle(wert: XlsxWert, art: XlsxSpalte["art"], ort: string): string {
  if (wert === null || wert === "") return "";
  if (art === "betrag" && typeof wert === "number") return `<c r="${ort}" s="${STIL.betrag}"><v>${wert / 100}</v></c>`;
  if (art === "datum") return `<c r="${ort}" s="${STIL.datum}"><v>${serienzahl(String(wert))}</v></c>`;
  return `<c r="${ort}" t="inlineStr"><is><t xml:space="preserve">${xml(String(wert))}</t></is></c>`;
}

const KOPF = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const HAUPT = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const BEZUG = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PAKET = "http://schemas.openxmlformats.org/package/2006";

const STILE = `${KOPF}<styleSheet xmlns="${HAUPT}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`;

export function xlsx(blatt: string, spalten: readonly XlsxSpalte[], zeilen: readonly XlsxWert[][]): Uint8Array {
  const kopf = spalten.map((s, i) => `<c r="${spaltenname(i)}1" s="${KOPF_STIL}" t="inlineStr"><is><t>${xml(s.titel)}</t></is></c>`).join("");
  const daten = zeilen.map(
    (zeile, z) => `<row r="${z + 2}">${zeile.map((wert, i) => zelle(wert, spalten[i]!.art, `${spaltenname(i)}${z + 2}`)).join("")}</row>`,
  );
  const letzte = `${spaltenname(spalten.length - 1)}${zeilen.length + 1}`;
  const sheet = `${KOPF}<worksheet xmlns="${HAUPT}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${spalten
    .map((s, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.breite}" customWidth="1"/>`)
    .join("")}</cols><sheetData><row r="1">${kopf}</row>${daten.join("")}</sheetData><autoFilter ref="A1:${letzte}"/></worksheet>`;
  const name = xml(blatt.replaceAll(/[[\]:*?/\\]/g, " ").slice(0, 31));
  const dateien = {
    "[Content_Types].xml": `${KOPF}<Types xmlns="${PAKET}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${KOPF}<Relationships xmlns="${PAKET}/relationships"><Relationship Id="rId1" Type="${BEZUG}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${KOPF}<workbook xmlns="${HAUPT}" xmlns:r="${BEZUG}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${KOPF}<Relationships xmlns="${PAKET}/relationships"><Relationship Id="rId1" Type="${BEZUG}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${BEZUG}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STILE,
    "xl/worksheets/sheet1.xml": sheet,
  };
  return zipSync(Object.fromEntries(Object.entries(dateien).map(([pfad, text]) => [pfad, strToU8(text)])));
}
