import { RECHTSFORM_KEYS } from "@haben/core";
import { z } from "zod";

/** Teil der Adresse einer Firma (/f/<kennung>/…); dieselbe Regel hält die Datenbank (firmen_0001_firmen.sql) */
const KENNUNG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const UMLAUTE: Readonly<Record<string, string>> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/** Vorschlag aus dem Namen: „Müller Holding GmbH“ wird „mueller-holding“ */
export function kennungAus(name: string): string {
  const klein = name.toLowerCase().replace(/[äöüß]/g, (zeichen) => UMLAUTE[zeichen]!);
  const worte = klein
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-(gmbh|ug|gbr|ek|e-k)(-haftungsbeschraenkt)?(-co-kg)?-?$/, "");
  return worte.replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "firma";
}

export const farbeSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Eine Farbe wählen")
  .transform((farbe) => farbe.toUpperCase());

export const firmenAngabenSchema = z.object({
  name: z.string().trim().min(1, "Der Name der Firma fehlt").max(200, "Der Name ist zu lang"),
  kennung: z.string().trim().toLowerCase().regex(KENNUNG, "Kürzel: 1 bis 40 Kleinbuchstaben, Ziffern und Bindestriche, am Anfang und Ende kein Bindestrich"),
  farbe: farbeSchema,
  rechtsform: z.enum(RECHTSFORM_KEYS),
  kontenrahmen: z.enum(["SKR03", "SKR04"]),
  /** Nummer der Firma, aus der Gestaltung, Texte und Artikel kommen */
  vorlage: z.number().int().min(1).nullable(),
});

export type FirmenAngaben = z.infer<typeof firmenAngabenSchema>;

/** Farben zur Auswahl, gut unterscheidbar in hell und dunkel; die erste freie ist vorbelegt */
export const FIRMENFARBEN = ["#2563EB", "#B45309", "#0F766E", "#BE185D", "#6D28D9", "#4D7C0F", "#B91C1C", "#0E7490", "#475569", "#A16207"] as const;

export const naechsteFarbe = (vergeben: readonly (string | null)[]): string => FIRMENFARBEN.find((farbe) => !vergeben.includes(farbe)) ?? FIRMENFARBEN[0];
