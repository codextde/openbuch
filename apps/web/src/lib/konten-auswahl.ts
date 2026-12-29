import { z } from "zod/mini";

/* Auswahl von „Konten“ über Zeitraum und Jahr hinaus, für die Seiten und ihre Dateien gleich */

export const kontenOptionen = {
  /** Auch Konten ohne Buchung im Zeitraum */
  leer: z.optional(z.literal("ja")),
  /** Verkehrszahlen ab Jahresbeginn neben denen des Zeitraums */
  kumuliert: z.optional(z.literal("ja")),
};

export const PERSONEN_ARTEN = ["kunden", "lieferanten"] as const;
export type PersonenArt = (typeof PERSONEN_ARTEN)[number];
export const PERSONEN_TITEL = { kunden: "Kunden", lieferanten: "Lieferanten" } as const;

const mitAbfrage = (pfad: string, werte: Record<string, string | undefined>) => {
  const params = new URLSearchParams(Object.entries(werte).flatMap(([key, wert]) => (wert ? [[key, wert]] : [])));
  return params.size > 0 ? `${pfad}?${params}` : pfad;
};

export const saldenAdresse = (format: "csv" | "pdf", jahr: number, zeitraum: string, wahl: { leer?: "ja"; nummern?: "heute" } = {}) =>
  mitAbfrage(`/api/konten/${jahr}`, { zeitraum, leer: wahl.leer, nummern: wahl.nummern, format: format === "pdf" ? "pdf" : undefined });

export const personenAdresse = (format: "csv" | "pdf", jahr: number, zeitraum: string, art: PersonenArt, leer?: "ja") =>
  mitAbfrage(`/api/konten/${jahr}`, { zeitraum, art, leer, format: format === "pdf" ? "pdf" : undefined });

export const kontenblattAdresse = (format: "csv" | "pdf", jahr: number, konto: string, zeitraum: string, vonBis: { von: string; bis: string } | null) =>
  mitAbfrage(`/api/konten/${jahr}`, { ...(vonBis ?? { zeitraum }), konto, format: format === "pdf" ? "pdf" : undefined });
