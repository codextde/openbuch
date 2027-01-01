import { compactIban, ibanProblem } from "@haben/core";
import { land } from "../../lib/land.ts";
import { emailFehler } from "../../lib/use-submit-check.ts";
import type { FirmaErsteAngaben } from "../../server/modules/auswertungen/index.ts";

export type FirmaTexte = Pick<FirmaErsteAngaben, "name" | "strasse" | "plz" | "ort" | "email" | "iban">;

/** Leere Felder sind erlaubt: Was fehlt, nennt später die Rechnung, die es braucht */
export function firmaFehler({ plz, email, iban }: FirmaTexte) {
  return {
    "firma-plz": plz.trim() !== "" && !land.firmenPlz.muster.test(plz.trim()) ? land.firmenPlz.meldung : null,
    "firma-email": emailFehler(email),
    "firma-iban": ibanProblem(iban),
  };
}

export const firmaBereinigt = (firma: FirmaErsteAngaben): FirmaErsteAngaben => ({
  ...firma,
  plz: firma.plz.trim(),
  email: firma.email.trim(),
  iban: compactIban(firma.iban),
});
