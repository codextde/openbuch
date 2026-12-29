import type { CompanyInput } from "../modules/stammdaten/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { UserError } from "../errors.ts";
import type { KontoRechte } from "./konto.ts";

/** Wohin Kunden zahlen: Wer hier etwas ändert, leitet das Geld jeder neuen Rechnung um */
const ZAHLUNGSDATEN = ["bank", "iban", "bic", "kontoinhaber", "glaeubigerId", "zahlungslink"] as const;

/** Das Recht auf die Einstellungen reicht dafür nicht, wie bei den weiteren Bankverbindungen; ein fehlendes Feld bleibt unverändert */
export async function zahlungsdatenNurVomInhaber(user: KontoRechte, eingabe: Pick<CompanyInput, (typeof ZAHLUNGSDATEN)[number]>): Promise<void> {
  if (user.konto === "inhaber") return;
  const vorher = await loadCompany();
  const ohneLeerzeichen = (wert: string) => wert.replaceAll(/\s/g, "");
  if (ZAHLUNGSDATEN.some((feld) => eingabe[feld] !== undefined && ohneLeerzeichen(eingabe[feld]) !== ohneLeerzeichen(vorher[feld])))
    throw new UserError("Bankverbindung, Gläubiger-ID und Zahlungslink ändert nur ein Inhaber.");
}
