import { inCents, LOHNBUERO_ART_KEYS, LOHNBUERO_HOECHSTBETRAG, type LohnbueroZeile } from "@haben/core";
import { z } from "zod";
import { LOHNBUCHUNG_QUELLEN } from "../../db/openbuch/lohnbuero.ts";
import { UserError } from "../../errors.ts";

export class LohnbueroError extends UserError {}

/** Hinweise vor dem Buchen; wer trotzdem bucht, schickt ihre Schlüssel mit */
export const HINWEIS_ARTEN = ["doppelt", "intern", "direkt", "gemeldet", "datei"] as const;
export type HinweisArt = (typeof HINWEIS_ARTEN)[number];

const cents = inCents(z.number().int().min(-LOHNBUERO_HOECHSTBETRAG, "Höchstens 20.000.000 €.").max(LOHNBUERO_HOECHSTBETRAG, "Höchstens 20.000.000 €."));
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((wert) => wert || null);

export const zeileSchema = z.object({
  art: z.enum(LOHNBUERO_ART_KEYS),
  betrag: cents,
  text: text(120),
  ustBrutto: cents.nullish().transform((wert) => wert ?? null),
  kost1: text(36),
  kost2: text(36),
}) satisfies z.ZodType<LohnbueroZeile>;

export const monatSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Wähle einen Monat.");

export const lohnbuchungSchema = z.object({
  /** Vom Formular vergeben, damit ein zweites Absenden dieselbe Buchung trifft */
  id: z.uuid(),
  monat: monatSchema,
  zahltag: z.iso.date("Trage den Tag der Auszahlung ein."),
  bezeichnung: z.string().trim().max(80, "Höchstens 80 Zeichen.").default(""),
  quelle: z.enum(LOHNBUCHUNG_QUELLEN).default("manuell"),
  zeilen: z.array(zeileSchema).max(200, "Höchstens 200 Zeilen."),
  /** Storniert die genannte Buchung und bucht diese an ihrer Stelle, in einem Schritt */
  korrektur: z.object({ id: z.uuid(), grund: z.string().trim().min(3, "Nenne den Grund der Korrektur.").max(500) }).nullish(),
  gesehen: z.array(z.enum(HINWEIS_ARTEN)).default([]),
});

export type LohnbuchungEingabe = z.input<typeof lohnbuchungSchema>;
export type Lohnbuchung = z.output<typeof lohnbuchungSchema>;

export const stornoSchema = z.object({
  id: z.uuid(),
  grund: z.string().trim().min(3, "Nenne den Grund des Stornos.").max(500),
  gesehen: z.array(z.enum(HINWEIS_ARTEN)).default([]),
});

export type StornoEingabe = z.input<typeof stornoSchema>;

/** „2026-11“ → der erste Tag, wie er in der Datenbank steht */
export const monatsErster = (monat: string): string => `${monat}-01`;
