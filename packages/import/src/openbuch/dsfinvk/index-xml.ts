import { DSFINVK_DTD_DATEI } from "./dtd.ts";
import { DSFINVK_DATEIEN, DSFINVK_TABELLEN, type DsfinvkDatei, type DsfinvkFeld } from "./tabellen.ts";

/** Ein Zertifikat füllt zwei Felder mit je 1000 Zeichen; ein längeres bekommt weitere (DSFinV-K 2.4, Tz. 3.2.7) */
export const ZERTIFIKAT_JE_FELD = 1000;
const ROEMISCH = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
export const zertifikatFeld = (nummer: number): string => `TSE_ZERTIFIKAT_${ROEMISCH[nummer]!}`;
export const ZERTIFIKAT_FELDER = { mindestens: 2, hoechstens: ROEMISCH.length };

/** Felder einer Datei in diesem Export, mit so vielen für das Zertifikat, wie das längste braucht */
export const felderVon = (datei: DsfinvkDatei, zertifikatFelder: number): readonly DsfinvkFeld[] => [
  ...DSFINVK_TABELLEN[datei].felder,
  ...(datei === "tse"
    ? Array.from(
        { length: zertifikatFelder - ZERTIFIKAT_FELDER.mindestens },
        (_, i): DsfinvkFeld => [
          zertifikatFeld(ZERTIFIKAT_FELDER.mindestens + i),
          "Weitere 1000 Zeichen des base64-codierten Zertifikats der TSE",
          { text: ZERTIFIKAT_JE_FELD },
        ],
      )
    : []),
];

const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const element = (name: string, inhalt: string) => (inhalt ? `<${name}>${xml(inhalt)}</${name}>` : `<${name} />`);

function spalte([name, beschreibung, art]: DsfinvkFeld): string[] {
  const typ =
    "text" in art
      ? ["<AlphaNumeric />", `<MaxLength>${art.text}</MaxLength>`]
      : art.stellen === 0
        ? ["<Numeric />"]
        : ["<Numeric>", `  <Accuracy>${art.stellen}</Accuracy>`, "</Numeric>"];
  return ["<VariableColumn>", ...[element("Name", name), element("Description", beschreibung), ...typ].map((z) => `  ${z}`), "</VariableColumn>"];
}

function tabelle(datei: DsfinvkDatei, zertifikatFelder: number): string[] {
  const innen = (zeilen: readonly string[]) => zeilen.map((z) => `  ${z}`);
  return [
    "<Table>",
    ...innen([
      element("URL", `${datei}.csv`),
      element("Name", DSFINVK_TABELLEN[datei].name),
      element("Description", `${datei}.csv`),
      "<UTF8 />",
      "<DecimalSymbol>,</DecimalSymbol>",
      "<DigitGroupingSymbol>.</DigitGroupingSymbol>",
      "<Range>",
      "  <From>2</From>",
      "</Range>",
      "<VariableLength>",
      ...innen([
        "<ColumnDelimiter>;</ColumnDelimiter>",
        "<RecordDelimiter>&#xD;&#xA;</RecordDelimiter>",
        '<TextEncapsulator>"</TextEncapsulator>',
        ...felderVon(datei, zertifikatFelder).flatMap(spalte),
      ]),
      "</VariableLength>",
    ]),
    "</Table>",
  ];
}

/** index.xml wie die amtliche des BZSt, mit Name und Ort der Firma */
export function dsfinvkIndexXml(firma: { name: string; ort: string }, zertifikatFelder: number = ZERTIFIKAT_FELDER.mindestens): string {
  const zeilen = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<!DOCTYPE DataSet SYSTEM "${DSFINVK_DTD_DATEI}">`,
    "<DataSet>",
    "  <Version>1.0</Version>",
    "  <DataSupplier>",
    `    ${element("Name", firma.name)}`,
    `    ${element("Location", firma.ort)}`,
    "    <Comment>Datentraegerueberlassung nach GDPdU vom 12.11.2010</Comment>",
    "  </DataSupplier>",
    "  <Media>",
    "    <Name>CD Nummer 1</Name>",
    ...DSFINVK_DATEIEN.flatMap((datei) => tabelle(datei, zertifikatFelder)).map((z) => `    ${z}`),
    "  </Media>",
    "</DataSet>",
  ];
  return `${zeilen.join("\r\n")}\r\n`;
}
