import type { Rolle } from "../../../../lib/rollen.ts";
import { gbrPartnerAuswahl, type loadCompany } from "../../stammdaten/index.ts";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

/** Angaben der Firma auf der Bankseite; Name und IBAN für das erste Konto nur, solange es keines gibt und nur für Inhaber */
export async function firmaAufBankseite(company: Firma, konten: number, rolle: Rolle) {
  const vorgabe = konten === 0 && rolle === "inhaber" && company.iban !== "";
  return {
    gbrPartners: await gbrPartnerAuswahl(company.rechtsform),
    firmenkonto: vorgabe ? { name: company.bank || "Geschäftskonto", iban: company.iban } : null,
  };
}
