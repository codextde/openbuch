import { germanDay, type WirtschaftsjahrEinstellung, wirtschaftsjahrZu, type Zeitraum } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, LETZTES_JAHR, tageZuArt } from "./jahre.ts";

/* Auswahl von „EÜR“ bzw. „GuV“ in der Adresse, für Seite (/auswertungen/gewinn) und Export (/api/auswertungen/gewinn/<format>) gleich */

export const gewinnSuche = z.object({
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
  /** Aufgeklappte Zeile: Schlüssel der EÜR (etwa „ausgabe:software“) oder der GuV */
  position: z.optional(z.string().check(z.regex(/^[A-Za-z0-9:]{1,60}$/))),
});
export type GewinnSuche = z.infer<typeof gewinnSuche>;

export interface GewinnWahl {
  jahr: number;
  /** jahr, q1–q4 oder m1–m12 wie in der BWA */
  art: string;
  zeitraum: Zeitraum;
}

/** Ohne Angabe das laufende Wirtschaftsjahr */
export function gewinnWahl(s: GewinnSuche, einstellung: WirtschaftsjahrEinstellung, now = new Date()): GewinnWahl {
  const jahr = s.jahr ?? wirtschaftsjahrZu(germanDay(now), einstellung).jahr;
  const art = s.zeitraum ?? "jahr";
  return { jahr, art, zeitraum: tageZuArt(jahr, art, einstellung) };
}

/** `vordruck`: die Zeilen der Anlage EÜR mit ihrer Kennung, nur für ein ganzes Jahr */
export function gewinnExport(format: "csv" | "pdf", { jahr, art }: GewinnWahl, zusatz: { position?: string | undefined; vordruck?: true } = {}): string {
  const params = new URLSearchParams({ jahr: String(jahr), zeitraum: art });
  if (zusatz.position) params.set("position", zusatz.position);
  if (zusatz.vordruck) params.set("vordruck", "1");
  return `/api/auswertungen/gewinn/${format}?${params}`;
}

export function gewinnAusAbfrage(abfrage: URLSearchParams): GewinnSuche | null {
  const { jahr, ...roh } = Object.fromEntries(abfrage);
  const s = gewinnSuche.safeParse({ ...roh, ...(jahr === undefined ? {} : { jahr: /^\d{4}$/.test(jahr) ? Number(jahr) : jahr }) });
  return s.success ? s.data : null;
}
