import { compactIban, isValidBic, isValidIban, UEBERWEISUNGSZWECK_MAX } from "@haben/core";
import { z } from "zod";

/** 0,01 bis 999.999.999,99 Euro, die Grenzen des Schemas der DK */
export const betragSchema = z.int().min(1, "Betrag fehlt").max(99_999_999_999, "Betrag: höchstens 999.999.999,99 €");

export const zweckSchema = z.string().trim().max(UEBERWEISUNGSZWECK_MAX, `Verwendungszweck: höchstens ${UEBERWEISUNGSZWECK_MAX} Zeichen`).default("");

/** Wohin eine Überweisung geht und mit welchem Text */
export const zahlungszielSchema = z.object({
  empfaenger: z.string().trim().min(1, "Empfänger fehlt").max(70, "Empfänger: höchstens 70 Zeichen"),
  iban: z.string().trim().max(60).transform(compactIban).refine(isValidIban, "Die IBAN stimmt nicht (Prüfziffer oder Länge)."),
  bic: z
    .string()
    .trim()
    .max(20)
    .default("")
    .transform(compactIban)
    .refine((bic) => bic === "" || isValidBic(bic), "BIC hat 8 oder 11 Zeichen, etwa COBADEFFXXX"),
  zweck: zweckSchema,
  contactId: z.uuid().nullable().default(null),
});
