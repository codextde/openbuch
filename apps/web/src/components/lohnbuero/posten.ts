import { kalenderjahr, monatsname } from "@haben/core";
import type { ZuZahlen } from "../../server/modules/lohnbuero/index.ts";

/** Verbindlichkeiten der Lohnbuchung, wie Liste und Buchung sie nennen */
export const ZU_ZAHLEN_NAME: Record<ZuZahlen, string> = {
  netto: "Nettolöhne",
  lohnsteuer: "Lohnsteuer",
  sozialversicherung: "Sozialversicherung",
  vermoegensbildung: "Vermögensbildung",
  einbehalt: "Einbehalte",
};

/** An wen das Geld geht */
export const ZU_ZAHLEN_AN: Record<ZuZahlen, string> = {
  netto: "an Beschäftigte",
  lohnsteuer: "ans Finanzamt",
  sozialversicherung: "an Krankenkassen und Minijob-Zentrale",
  vermoegensbildung: "an Bausparkasse, Fonds oder Versicherung",
  einbehalt: "etwa an Gläubiger einer Pfändung",
};

export const ZU_ZAHLEN_ARTEN = Object.keys(ZU_ZAHLEN_NAME) as ZuZahlen[];

export const QUELLE_TEXT = { manuell: "von Hand erfasst", datev: "aus einem DATEV-Buchungsstapel", csv: "aus einer CSV-Datei" } as const;

/** Monat (JJJJ-MM) in Worten: „November 2026“ */
export const monatTitel = (monat: string) => monatsname(kalenderjahr(monat), Number(monat.slice(5, 7)));
