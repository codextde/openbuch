import { germanDay, wirtschaftsjahrZu, type BwaForm, type WirtschaftsjahrEinstellung, type Zeitraum } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, LETZTES_JAHR, tageZuArt } from "./jahre.ts";

/*
 * Weitere Ansichten der BWA in der Adresse, für Seite (/auswertungen/bwa/ansichten) und Export (/api/auswertungen/bwa-ansicht/<format>)
 * gleich. Jahr und Zeitraum heißen wie auf der Seite der BWA, damit der Wechsel zwischen den Ansichten sie behält.
 */

export const BWA_ANSICHTEN = ["anteile", "jahr", "rueckschau", "plan", "leistung"] as const;
export type BwaAnsicht = (typeof BWA_ANSICHTEN)[number];

export const BWA_ANSICHT_NAME: Record<BwaAnsicht, string> = {
  anteile: "Anteile",
  jahr: "Jahresübersicht",
  rueckschau: "Rückschau",
  plan: "Plan und Ist",
  leistung: "Leistung und Zahlung",
};

/** Die Überleitung von der Leistung zur Zahlung gibt es nur mit EÜR: Bei Bilanzierung zählt die Zahlung ohnehin nicht */
export const ansichtenFuer = (form: BwaForm): BwaAnsicht[] => BWA_ANSICHTEN.filter((a) => a !== "leistung" || form === "form43");

export const bwaAnsichtSuche = z.object({
  ansicht: z.optional(z.enum(BWA_ANSICHTEN)),
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
  leer: z.optional(z.literal(1)),
});
export type BwaAnsichtSuche = z.infer<typeof bwaAnsichtSuche>;

export interface BwaAnsichtWahl {
  ansicht: BwaAnsicht;
  jahr: number;
  /** jahr, q1–q4 oder m1–m12 wie auf der Seite der BWA */
  art: string;
  zeitraum: Zeitraum;
  /** Spalten der Jahresübersicht und Rückschau */
  raster: "monat" | "quartal";
}

const monatVon = (datum: string) => Number(datum.slice(5, 7));

/** Ohne Angabe der laufende Monat; das laufende Jahr reicht bis zum laufenden Monat */
export function bwaAnsichtWahl(s: BwaAnsichtSuche, einstellung: WirtschaftsjahrEinstellung, now = new Date()): BwaAnsichtWahl {
  const heute = germanDay(now);
  const laufend = wirtschaftsjahrZu(heute, einstellung).jahr;
  const jahr = s.jahr ?? laufend;
  const art = s.zeitraum ?? `m${monatVon(heute)}`;
  const ganz = tageZuArt(jahr, art, einstellung);
  const zeitraum = art === "jahr" && jahr === laufend ? { von: ganz.von, bis: tageZuArt(jahr, `m${monatVon(heute)}`, einstellung).bis } : ganz;
  return { ansicht: s.ansicht ?? "jahr", jahr, art, zeitraum, raster: art.startsWith("q") ? "quartal" : "monat" };
}

/** Jahr und Zeitraum für die Seite der BWA, damit eine Spalte dort aufgeht */
export function bwaZeitraumSuche({ von, bis }: Zeitraum, einstellung: WirtschaftsjahrEinstellung) {
  const { jahr } = wirtschaftsjahrZu(bis, einstellung);
  const monate = (monatVon(bis) - monatVon(von) + 12) % 12;
  if (monate === 0) return { jahr, zeitraum: `m${monatVon(bis)}` };
  const seitBeginn = (monatVon(von) - einstellung.beginnMonat + 12) % 12;
  if (monate === 11 && seitBeginn === 0) return { jahr, zeitraum: "jahr" };
  if (monate === 2 && seitBeginn % 3 === 0) return { jahr, zeitraum: `q${seitBeginn / 3 + 1}` };
  return { jahr, zeitraum: "frei", von, bis };
}

export function bwaAnsichtExport(format: "csv" | "pdf", { ansicht, jahr, art }: BwaAnsichtWahl, leer: boolean): string {
  const params = new URLSearchParams({ ansicht, jahr: String(jahr), zeitraum: art, ...(leer ? { leer: "1" } : {}) });
  return `/api/auswertungen/bwa-ansicht/${format}?${params}`;
}

/** Wie `bwaSucheAusAbfrage`: Zahlen kommen hier als Text */
export function bwaAnsichtAusAbfrage(abfrage: URLSearchParams): BwaAnsichtSuche | null {
  const roh: Record<string, unknown> = Object.fromEntries(abfrage);
  for (const key of ["jahr", "leer"]) if (typeof roh[key] === "string" && /^\d+$/.test(roh[key])) roh[key] = Number(roh[key]);
  const s = bwaAnsichtSuche.safeParse(roh);
  return s.success ? s.data : null;
}
