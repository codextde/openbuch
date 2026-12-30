import type { TaxTreatment } from "@haben/core";

/** Steuerfälle einer freien Korrektur: Bei ihnen steht fest, wo und wann die Minderung zu melden ist. Alles andere geht nur an der Rechnung selbst. */
export const KORREKTUR_STEUERFAELLE = [
  "regulaer",
  "kleinunternehmer",
  "bauleistung_13b",
  "reverse_charge",
  "ig_lieferung",
  "drittland",
] as const satisfies readonly TaxTreatment[];
