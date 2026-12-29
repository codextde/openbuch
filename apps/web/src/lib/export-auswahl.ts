import { wirtschaftsjahrZu, type WirtschaftsjahrEinstellung, type Zeitraum, germanDay } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, freierZeitraumFehler, HOECHSTENS_JAHRE, LETZTES_JAHR, tageZuArt } from "./jahre.ts";

/* Seite „Exporte“ (/exporte): ein Zeitraum für alle Downloads; die Dateien kommen von /api/exporte/<art> mit genau diesen Tagen */

const datum = z.iso.date();

export const exportSuche = z.object({
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2])|frei)$/))),
  von: z.optional(datum),
  bis: z.optional(datum),
});
export type ExportSuche = z.infer<typeof exportSuche>;

export interface ExportWahl {
  jahr: number;
  art: string;
  zeitraum: Zeitraum;
}

/** Ohne Angabe der vergangene Monat: Er ist fertig und geht an die Kanzlei */
export function exportWahl(s: ExportSuche, einstellung: WirtschaftsjahrEinstellung, now = new Date()): ExportWahl {
  if (s.zeitraum === "frei" && s.von && s.bis && s.von <= s.bis) {
    return { jahr: wirtschaftsjahrZu(s.bis, einstellung).jahr, art: "frei", zeitraum: { von: s.von, bis: s.bis } };
  }
  const heute = germanDay(now);
  const vormonat = Number(heute.slice(5, 7)) === 1 ? 12 : Number(heute.slice(5, 7)) - 1;
  const jahr = s.jahr ?? (s.zeitraum ? wirtschaftsjahrZu(heute, einstellung).jahr : jahrDesVormonats(heute, vormonat, einstellung));
  const art = s.zeitraum && s.zeitraum !== "frei" ? s.zeitraum : s.zeitraum ? "jahr" : `m${vormonat}`;
  return { jahr, art, zeitraum: tageZuArt(jahr, art, einstellung) };
}

function jahrDesVormonats(heute: string, vormonat: number, einstellung: WirtschaftsjahrEinstellung): number {
  const { jahr } = wirtschaftsjahrZu(heute, einstellung);
  const kandidat = tageZuArt(jahr, `m${vormonat}`, einstellung);
  return kandidat.von <= heute ? jahr : jahr - 1;
}

/** Zeitraum der DATEV-Exporte („03“, „Q1“, leer = Jahr); null bei Von–bis, ein Stapel gilt für ganze Monate */
export const datevZeitraum = ({ art }: ExportWahl): string | null =>
  art === "frei" ? null : art === "jahr" ? "" : art.startsWith("q") ? `Q${art.slice(1)}` : art.slice(1).padStart(2, "0");

export const EXPORT_ARTEN = ["bankumsaetze", "rechnungen", "belege", "dateien", "kontenblaetter", "kontaktkonten", "pruefung"] as const;
export type ExportArt = (typeof EXPORT_ARTEN)[number];

const schalter = z.optional(z.literal("1"));

export const exportAbfrage = z
  .object({
    von: datum,
    bis: datum,
    /** Bankumsätze: nur die noch nicht zugeordneten */
    offene: schalter,
    /** Listen und Dateien nach dem Tag der Zahlung statt nach dem Belegdatum */
    nach: z.optional(z.enum(["beleg", "zahlung"])),
    /** Betriebsprüfung */
    anlagen: schalter,
    protokoll: schalter,
    dateien: schalter,
  })
  .check(
    z.refine(({ von, bis }) => freierZeitraumFehler({ von, bis }, HOECHSTENS_JAHRE) === null, {
      error: `Der Zeitraum beginnt vor seinem Ende und umfasst höchstens ${HOECHSTENS_JAHRE} Kalenderjahre.`,
    }),
  );
export type ExportAbfrage = z.infer<typeof exportAbfrage>;

export function exportAdresse(art: ExportArt, { von, bis }: Zeitraum, optionen: Omit<Partial<ExportAbfrage>, "von" | "bis"> = {}): string {
  const params = new URLSearchParams({ von, bis });
  for (const [key, wert] of Object.entries(optionen)) if (wert) params.set(key, wert);
  return `/api/exporte/${art}?${params}`;
}
