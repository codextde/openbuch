import { inCents, KENNZAHL_GRENZE } from "@haben/core";
import { z } from "zod";

// Negativ möglich, etwa wenn Gutschriften im Monat überwiegen
export const centsSchema = inCents(z.number().int().min(-KENNZAHL_GRENZE).max(KENNZAHL_GRENZE));

/** Kennzahlen, wie jemand sie statt der berechneten einträgt (saveVatDraft); was es in der Eingabe früher nicht gab, ist 0 */
export const kennzahlenVonHand = {
  kz81: centsSchema,
  kz86: centsSchema,
  kz87: centsSchema.default(0),
  kz21: centsSchema,
  kz45: centsSchema,
  kz60: centsSchema.default(0),
  kz48: centsSchema,
  kz66: centsSchema,
  kz46: centsSchema.default(0),
  kz47: centsSchema.default(0),
  kz84: centsSchema.default(0),
  kz85: centsSchema.default(0),
  kz67: centsSchema.default(0),
  kz41: centsSchema.default(0),
  kz43: centsSchema.default(0),
  kz89: centsSchema.default(0),
  kz93: centsSchema.default(0),
  kz35: centsSchema.default(0),
  kz36: centsSchema.default(0),
  kz95: centsSchema.default(0),
  kz98: centsSchema.default(0),
  kz61: centsSchema.default(0),
  kz62: centsSchema.default(0),
  // Im ERiC-Schema nie negativ (GanzzahlNichtNeg)
  kz50: inCents(z.number().int().min(0, "Kz 50 ist nie negativ.").max(KENNZAHL_GRENZE)).default(0),
  kz39: centsSchema.default(0),
  // § 15a mit Vorzeichen: zurückzuzahlen negativ (Anleitung zur Umsatzsteuer-Voranmeldung 2026, Zeile 44)
  kz64: centsSchema.default(0),
};
