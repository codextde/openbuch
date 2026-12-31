import { type Bestandteil, istKurzarbeit, istStundenlohn, monatsgrenzen } from "@haben/core";
import type { Employee } from "./lohndaten.ts";

/* Arbeitsstunden für die Unfallversicherung (§ 28a Abs. 2a SGB IV): beim Stundenlohn die bezahlten, sonst die vereinbarten ohne Feiertage, Urlaub und Kurzarbeit */

type Monat = {
  jahr: number;
  monat: number;
  bestandteile: readonly Bestandteil[];
  e: Pick<Employee, "arbeitszeit" | "arbeitetFeiertags" | "urlaubstage" | "eintritt" | "austritt" | "fehlzeiten">;
};

/** Stunden eines abgerechneten Monats in Hundertsteln; null ohne Arbeitszeit */
export function stundenImMonat({ jahr, monat, bestandteile, e }: Monat, feiertageAmOrt: (jahr: number) => ReadonlyMap<string, string>): number | null {
  const bezahlt = bestandteile.filter((b) => b.lohnart === "stunden" || b.lohnart === "ueberstunden");
  if (bestandteile.some((b) => istStundenlohn(b.lohnart))) return bezahlt.reduce((s, b) => s + (b.menge ?? 0), 0);
  const tage = e.arbeitszeit.filter((h) => h > 0).length;
  if (tage === 0) return null;
  const { letzter } = monatsgrenzen(jahr, monat);
  const ohneLohn = (tag: string) => (e.fehlzeiten ?? []).some((f) => f.von <= tag && (f.bis === null || tag <= f.bis));
  const feiertage = e.arbeitetFeiertags ? new Map<string, string>() : feiertageAmOrt(jahr);
  const soll = Array.from({ length: Number(letzter.slice(8)) }, (_, i) => `${letzter.slice(0, 8)}${String(i + 1).padStart(2, "0")}`)
    .filter((tag) => tag >= e.eintritt && (e.austritt === null || tag <= e.austritt) && !feiertage.has(tag) && !ohneLohn(tag))
    .reduce((s, tag) => s + (e.arbeitszeit[(new Date(`${tag}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0), 0);
  const jeTag = e.arbeitszeit.reduce((s, h) => s + h, 0) / tage;
  const ueberstunden = bezahlt.reduce((s, b) => s + (b.menge ?? 0), 0);
  const kurzarbeit = bestandteile.filter((b) => istKurzarbeit(b.lohnart)).reduce((s, b) => s + (b.menge ?? 0), 0);
  // Urlaub steht in Zehnteltagen je Jahr
  return Math.max(Math.round(soll + ueberstunden - kurzarbeit - ((e.urlaubstage ?? 0) / 10 / 12) * jeTag), 0);
}
