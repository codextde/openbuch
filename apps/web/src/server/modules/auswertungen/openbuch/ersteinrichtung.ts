import { z } from "zod";
import type { Tx } from "../../../db/index.ts";
import { type Company, type CompanyInput, companySchema, loadCompany } from "../../stammdaten/index.ts";
import { saveCompanyIn } from "../settings-guard.ts";

/*
 * Erster Schritt der Einrichtung: was jede Rechnung braucht. Die Angaben gehen durch dieselbe Prüfung wie die
 * Firmendaten; „bewusst gespeichert“ setzen erst die Antworten zu Rechtsform und Umsatzsteuer.
 */

const { name, strasse, plz, ort, bundesland, email, steuernummer, finanzamt, iban } = companySchema.shape;
export const firmaErsteAngabenSchema = z.object({ name, strasse, plz, ort, bundesland, email, steuernummer, finanzamt, iban });
export type FirmaErsteAngaben = z.infer<typeof firmaErsteAngabenSchema>;

export const firmaErsteAngaben = (company: Company): FirmaErsteAngaben => ({
  name: company.name,
  strasse: company.strasse,
  plz: company.plz,
  ort: company.ort,
  bundesland: company.bundesland,
  email: company.email,
  steuernummer: company.steuernummer,
  finanzamt: company.finanzamt,
  iban: company.iban,
});

export async function firmaErgaenzen(tx: Tx, angaben: FirmaErsteAngaben, today: string): Promise<void> {
  await saveCompanyIn(tx, { ...((await loadCompany(tx)) as CompanyInput), ...angaben }, today, { bewusst: false });
}
