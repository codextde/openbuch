import { type Bericht, berichtCsv } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { euerYear } from "./annual.ts";
import { type EuerZeile, euerZeilenFuerListe } from "./euer-zeilen.ts";

/** Die Anlage EÜR eines Jahres als Datei: Zeilen in ihrer Reihenfolge mit der Feldkennung, aus den Buchungen, nicht wie abgegeben (AU-015) */
export async function euerVordruckDatei(jahr: number, format: "csv" | "pdf", heute: string) {
  const euer = await euerYear(jahr);
  const { name: firma } = await loadCompany();
  const { einnahmen, ausgaben, korrekturen, privat } = euerZeilenFuerListe(euer);
  const tabelle = (titel: string, zeilen: readonly EuerZeile[], summe?: [string, number]): Bericht["tabellen"][number] => ({
    titel,
    spalten: [{ titel: "Kennung", breite: "7em" }, { titel: "Zeile" }, { titel: "Betrag", rechts: true, breite: "9em" }],
    zeilen: [...zeilen.map((z) => ({ zellen: [z.kz, z.label, z.amount] })), ...(summe ? [{ zellen: ["", ...summe], art: "summe" as const }] : [])],
    leer: "Keine Beträge.",
  });
  const bericht: Bericht = {
    titel: `Anlage EÜR ${jahr}: Zeilen mit Kennung`,
    firma,
    quer: false,
    kopf: [
      ["Jahr", String(jahr)],
      ["Stand", formatDate(heute)],
    ],
    tabellen: [
      tabelle("Betriebseinnahmen", einnahmen, ["Summe Betriebseinnahmen", euer.einnahmen]),
      tabelle("Betriebsausgaben", ausgaben, ["Summe Betriebsausgaben", euer.ausgaben]),
      ...(korrekturen.length > 0 ? [tabelle("Investitionsabzugsbetrag (§ 7g EStG)", korrekturen)] : []),
      tabelle("Ergebnis", [], [euer.gewinn < 0 ? "Verlust" : "Gewinn", euer.gewinn]),
      tabelle("Nachrichtlich, Entnahmen und Einlagen", privat),
    ],
    hinweise: [
      "Beträge in Euro, aus den Buchungen gerechnet. Das ist nicht die abgegebene Erklärung und kein amtlicher Vordruck; die Kennungen sind die Felder der elektronischen Anlage EÜR.",
    ],
  };
  const filename = companyFilename(`Anlage-EÜR-${jahr}`, firma, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
