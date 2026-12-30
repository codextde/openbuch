/**
 * NICHT ECHT: Antwort der Steuerdatenbank für Entwicklung, Tests und den Probelauf in der App. Es geht nichts hinaus, die
 * Merkmale sind erfunden: Steuerklasse I beim Haupt- und VI beim Nebenarbeitgeber, ohne Kinder, Kirchensteuer und Freibeträge.
 */
import { ELSTAM_TESTMERKER } from "./elstam.ts";
import { checkXml } from "./fake-client.ts";
import { ElsterEingabeError } from "./xml.ts";

const NS = "http://finkonsens.de/lavendel/datenuebermittler";
const wert = (xml: string, muster: RegExp): string => muster.exec(xml)?.[1] ?? "";

/** Bestätigungsliste zu einer Nachricht aus `buildElstamXml`, aufgebaut nach Aenderungsliste-v2.xsd */
export function elstamSimulation(anfrage: string): string {
  const fehler = checkXml(anfrage);
  if (fehler) throw new ElsterEingabeError(fehler);
  if (!anfrage.includes(`<Testmerker>${ELSTAM_TESTMERKER}</Testmerker>`)) throw new ElsterEingabeError("Die Simulation nimmt nur Testfälle mit Testmerker an.");
  const anmeldung = anfrage.includes("<DatenArt>DUeAnmelden</DatenArt>");
  const stnr = wert(anfrage, /stnrAG="(\d{13})"/);
  const klasse = anfrage.includes('istHauptarbeitgeber="true"') ? 1 : 6;
  const merkmale = [
    `<c:ListeBasisELStAM><c:BasisELStAM gueltigAb="${wert(anfrage, /refDatumAG="(\d{8})"/)}">`,
    `<c:Steuerklasse nummer="${klasse}"/><c:Kinderfreibetrag anzahl="0.0"/><c:Kirchensteuer konfession="--"/><c:Faktor wert="0"/>`,
    `<c:Freibetrag jahr="0" monat="0" woche="0" tag="0"/>`,
    `</c:BasisELStAM></c:ListeBasisELStAM>`,
  ];
  const text = `Simulation: ${anmeldung ? "Anmeldung" : "Abmeldung"} angenommen, nichts übermittelt`;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Aenderungsliste xmlns="${NS}/aenderungsliste/v2" xmlns:c="${NS}/types/complex/v2" stnrDUe="${stnr}" transferTicket="${"0".repeat(32)}"`,
    ` nutzdatenTicket="1" art="${anmeldung ? "ANMELDEBESTAETIGUNGSLISTE" : "ABMELDEBESTAETIGUNGSLISTE"}" laufendeNummer="999999999" anzahlTeillisten="0" schemaversion="2">`,
    `<Arbeitgeber stnrAG="${stnr}"><c:Arbeitnehmer idnr="${wert(anfrage, /idnr="(\d{11})"/)}">`,
    ...(anmeldung ? merkmale : []),
    `<c:AN-Verfahrenshinweis code="0" message="${text}" type="INFORMATION"/></c:Arbeitnehmer>`,
    `<c:AG-Verfahrenshinweis code="0" message="${text}" type="INFORMATION"/></Arbeitgeber></Aenderungsliste>`,
  ].join("\n");
}
