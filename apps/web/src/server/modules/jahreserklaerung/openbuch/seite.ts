import { gewinnermittlungImJahr, isPersonengesellschaft } from "@haben/core";
import { reportYears } from "../../auswertungen/index.ts";
import { jahrDesTages, loadCompany } from "../../stammdaten/index.ts";
import { today } from "../../../today.ts";
import { jahrAbgeschlossen } from "./kapital.ts";

/** Ohne Wahl das laufende Jahr oder, wo es um den Abschluss geht, das Vorjahr, wenn es dort Buchungen gibt */
async function gewaehltesJahr(jahr: number | undefined, abschluss: boolean): Promise<number> {
  if (jahr !== undefined) return jahr;
  const heute = await jahrDesTages(today());
  return abschluss && (await reportYears()).includes(heute - 1) ? heute - 1 : heute;
}

/** Was jede Seite unter Gesellschafter mit einem Jahr braucht */
export async function gesellschafterSeite(jahr: number | undefined, abschluss: boolean) {
  const [company, year] = [await loadCompany(), await gewaehltesJahr(jahr, abschluss)];
  const gesellschaft = isPersonengesellschaft(company.rechtsform);
  return {
    year,
    rechtsform: company.rechtsform,
    kontenrahmen: company.kontenrahmen,
    gesellschaft,
    bilanz: gesellschaft && gewinnermittlungImJahr(company, year) === "bilanz",
    abgeschlossen: await jahrAbgeschlossen(year),
    heute: today(),
  };
}
