import { gewinnermittlungImJahr, toCsv, toElsterSteuernummer } from "@haben/core";
import { buildEbilanzXml, EbilanzError } from "@haben/elster";
import { UserError } from "../../../errors.ts";
import { firmaImJahr } from "../../buchhaltung/index.ts";
import { PRODUKT_VERSION } from "../../elster/index.ts";
import { jahresabschluss } from "../../jahresabschluss/index.ts";
import { companyIssueSentences } from "../../stammdaten/index.ts";
import { ebilanzDaten } from "../ebilanz.ts";

export class EbilanzDateiError extends UserError {}

/**
 * E-Bilanz ohne eigene Hersteller-ID: derselbe Datensatz, den OpenBuch senden würde, als XBRL-Datei für ein Programm, das ihn
 * übermittelt, oder jedes Konto mit Saldo und Position der Taxonomie als Tabelle für ein Programm, das Salden einliest. Ein
 * Formular dafür hat Mein ELSTER nicht. Den ELSTER-Umschlag baut das sendende Programm mit seiner eigenen Hersteller-ID.
 */
export async function ebilanzDatei(year: number, format: "xbrl" | "csv", today: string): Promise<{ inhalt: string; filename: string; mimeType: string }> {
  const company = await firmaImJahr(year);
  if (gewinnermittlungImJahr(company, year) !== "bilanz") throw new EbilanzDateiError(`Für ${year} gilt die EÜR, eine E-Bilanz gibt es nur mit Bilanz.`);
  const abschluss = await jahresabschluss(year, today);
  const { daten, issues } = await ebilanzDaten(year, company);
  const fehler = [
    ...companyIssueSentences(company),
    ...(abschluss.bilanzierend ? abschluss.issues.filter((i) => i.tone === "fehler").map((i) => i.text) : []),
    ...issues.filter((i) => i.tone === "fehler").map((i) => i.text),
  ];
  if (fehler.length > 0) throw new EbilanzDateiError(fehler.join(" "));
  const stand = abschluss.bilanzierend && abschluss.status ? "" : "-vorlaeufig";
  if (format === "csv") {
    const rows = daten.konten.filter((k) => k.betrag !== 0).map((k) => [k.account, k.name, k.position, k.betrag]);
    return {
      inhalt: toCsv([["Konto", "Bezeichnung", "Position in der Taxonomie", "Saldo im Vorzeichen der Position"], ...rows]),
      filename: `E-Bilanz-${year}-Konten${stand}.csv`,
      mimeType: "text/csv",
    };
  }
  const xml = gebaut({
    year,
    steuernummer13: toElsterSteuernummer(company.steuernummer, company.bundesland!),
    firma: { name: company.name, strasse: company.strasse, plz: company.plz, ort: company.ort, telefon: company.telefon, email: company.email },
    ...daten,
    herstellerId: "00000",
    produktVersion: PRODUKT_VERSION,
    test: false,
    erstellt: today,
    berichtigt: false,
  });
  const instanz = /<xbrli:xbrl [\s\S]*<\/xbrli:xbrl>/.exec(xml);
  if (!instanz) throw new Error("E-Bilanz ohne XBRL-Instanz");
  return { inhalt: `<?xml version="1.0" encoding="UTF-8"?>\n${instanz[0]}\n`, filename: `E-Bilanz-${year}${stand}.xbrl`, mimeType: "application/xml" };
}

function gebaut(input: Parameters<typeof buildEbilanzXml>[0]): string {
  try {
    return buildEbilanzXml(input);
  } catch (error) {
    if (error instanceof EbilanzError) throw new EbilanzDateiError(error.message);
    throw error;
  }
}
