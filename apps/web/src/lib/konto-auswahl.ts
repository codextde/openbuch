import type { Zeitraum } from "@haben/core";
import { z } from "zod/mini";
import { auswahl, bwaSuche } from "./bwa-auswahl.ts";

/*
 * Auswahl des Kontos eines Kontakts in der Adresse (docs/kontakte.md): Kunde oder Lieferant und der Zeitraum wie in den
 * Auswertungen. Die Dateien (/api/kontaktkonto/<kontakt>/<format>) bekommen den gezeigten Zeitraum als Tage.
 */

export const KONTO_SEITEN = ["kunde", "lieferant"] as const;
export type KontoSeite = (typeof KONTO_SEITEN)[number];

const { jahr, zeitraum, von, bis } = bwaSuche.shape;
export const kontoSuche = z.object({ seite: z.optional(z.enum(KONTO_SEITEN)), jahr, zeitraum, von, bis });
export type KontoSuche = z.infer<typeof kontoSuche>;

/** Ohne Angabe das laufende Wirtschaftsjahr */
export const kontoWahl = (s: KontoSuche, beginnMonat: number, now = new Date()) =>
  auswahl({ jahr: s.jahr, zeitraum: s.zeitraum ?? "jahr", von: s.von, bis: s.bis }, beginnMonat, now);

export const KONTO_FORMATE = ["pdf", "csv", "saldenbestaetigung"] as const;
export type KontoFormat = (typeof KONTO_FORMATE)[number];

/** `rechnung`: am Sammelkontakt eine Rechnung des Empfängers, für den die Saldenbestätigung ist */
export const kontoDateiAdresse = (id: string, format: KontoFormat, seite: KontoSeite, { von, bis }: Zeitraum, rechnung?: string) =>
  `/api/kontaktkonto/${id}/${format}?${new URLSearchParams({ seite, von, bis, ...(rechnung ? { rechnung } : {}) })}`;
