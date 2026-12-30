import { gewinnermittlungImJahr, type Rechtsform } from "@haben/core";
import { UserError } from "../../../errors.ts";
import type { Company } from "../../stammdaten/index.ts";
import { euerYear } from "../annual.ts";
import { euerIssues } from "../euer-hinweise.ts";
import { gesamthandsgewinn } from "./gewerbesteuer-grundlage.ts";
import { jahrAbgeschlossen } from "./kapital.ts";

/**
 * Rechtsformen, deren Schlüssel im Vordruck GewSt 1 A mit ERiC geprüft ist (packages/elster/src/gewst.ts). OHG, KG, GmbH & Co. KG und
 * PartG fehlen dort; ihre Erklärung geht mit dem Werteblatt über Mein ELSTER.
 */
export const gewstSendbar = (rechtsform: Rechtsform): boolean => rechtsform === "gbr";

/** Gewinn für die Gewerbesteuererklärung und was dem Versand entgegensteht: laut EÜR oder, mit Bilanz, aus dem abgeschlossenen Jahr */
export async function gewstGewinn(year: number, firma: Company) {
  if (!gewstSendbar(firma.rechtsform))
    throw new UserError("Für diese Rechtsform geht die Gewerbesteuererklärung nur über Mein ELSTER. Die Werte stehen im Werteblatt.");
  if (gewinnermittlungImJahr(firma, year) !== "bilanz") {
    const euer = await euerYear(year);
    return { gewinn: euer.gewinn, hinweise: (optionen: Parameters<typeof euerIssues>[1]) => euerIssues(euer, optionen) };
  }
  if (!(await jahrAbgeschlossen(year))) throw new UserError(`Schließe zuerst das Jahr ${year} ab. Erst dann steht der Gewinn laut Bilanz fest.`);
  return { gewinn: await gesamthandsgewinn(year), hinweise: () => [] };
}
