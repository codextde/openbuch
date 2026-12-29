import { z } from "zod";
import { glnSchema } from "./kontaktangaben.ts";

/** Kennungen in den Firmendaten neben Steuernummer und USt-IdNr.; leer = keine, fehlt = unverändert */
export const firmenkennungen = {
  /** WEEE-Reg.-Nr. (§ 6 ElektroG) */
  weeeNummer: z.string().trim().max(40).optional(),
  /** Eigene GLN, in der E-Rechnung die Verkäuferkennung (BT-29) */
  gln: glnSchema.optional(),
};
