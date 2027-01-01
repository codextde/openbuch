import { createHash } from "node:crypto";
import { z } from "zod";
import { erneutDurchgehen, type Stand } from "../../../../lib/einrichtung.ts";
import type { Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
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

/** Kennung dessen, was die Einrichtung beim Öffnen gezeigt hat; ändert es jemand bis zum Speichern, passt sie nicht mehr */
export const einrichtungVersion = (stand: Stand, company: Company): string =>
  createHash("sha256")
    .update(JSON.stringify([stand, firmaErsteAngaben(company), company.foundedOn]))
    .digest("hex")
    .slice(0, 16);

export function pruefeVersion(version: string | undefined, stand: Stand, company: Company): void {
  if (version !== undefined && version !== einrichtungVersion(stand, company))
    throw new UserError(
      "Die Angaben wurden zwischenzeitlich geändert, etwa in einem anderen Tab. Gespeichert wurde nichts. Lade die Seite neu und versuch es noch einmal.",
    );
}

/** Ein leeres Feld löscht nichts; nach der ersten Einrichtung füllt der Schritt nur noch, was fehlt */
export async function firmaErgaenzen(tx: Tx, angaben: FirmaErsteAngaben, stand: Stand, today: string): Promise<void> {
  const company = await loadCompany(tx);
  const bisher = firmaErsteAngaben(company);
  const erneut = erneutDurchgehen(stand);
  const neue = Object.fromEntries(
    (Object.keys(bisher) as (keyof FirmaErsteAngaben)[]).filter((feld) => angaben[feld] && !(erneut && bisher[feld])).map((feld) => [feld, angaben[feld]]),
  );
  await saveCompanyIn(tx, { ...(company as CompanyInput), ...neue }, today, { bewusst: false });
}
