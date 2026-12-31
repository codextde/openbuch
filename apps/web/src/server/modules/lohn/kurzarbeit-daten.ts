import { abrechnungszeitraum, addDays, type KurzarbeitErgebnis, type KurzarbeitMonat, monatsgrenzen } from "@haben/core";
import { and, eq } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { payslipMitarbeiter } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";

export type KurzarbeitZeile = typeof kurzarbeitMonate.$inferSelect;

/** Erhöhter Leistungssatz mit einem Kinderfreibetrag ab 0,5 in den ELStAM oder der Bescheinigung der Agentur (Hinweise Kug, Nr. 12) */
export const leistungssatz = (e: Pick<Employee, "kinderfreibetraege">, z: Pick<KurzarbeitZeile, "erhoeht">): 1 | 2 =>
  z.erhoeht || e.kinderfreibetraege >= 500 ? 1 : 2;

/** Stunden des Monats nach der Arbeitszeit, geteilt in Tage mit Lohn und ohne: vor dem Eintritt, nach dem Austritt und Fehlzeiten */
export function stundenMitLohn(e: Pick<Employee, "eintritt" | "austritt" | "fehlzeiten" | "arbeitszeit">, jahr: number, monat: number) {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const zeiten = abrechnungszeitraum(jahr, monat, e.eintritt, e.austritt, e.fehlzeiten ?? [])?.lohnzeiten ?? [];
  const tage = Array.from({ length: Number(letzter.slice(8)) }, (_, i) => addDays(erster, i));
  const stunden = (liste: string[]) => liste.reduce((s, tag) => s + (e.arbeitszeit[(new Date(`${tag}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0), 0);
  const mit = stunden(tage.filter((tag) => zeiten.some((z) => z.von <= tag && tag <= z.bis)));
  return { mit, ohne: stunden(tage) - mit };
}

/** Angaben zur Kurzarbeit für die Rechnung eines Monats */
export async function kurzarbeitVon(q: Db | Tx, e: Employee, jahr: number, monat: number): Promise<{ kurzarbeit?: KurzarbeitMonat }> {
  const [z] = await q
    .select()
    .from(kurzarbeitMonate)
    .where(and(eq(kurzarbeitMonate.employeeId, e.id), eq(kurzarbeitMonate.monat, monatsgrenzen(jahr, monat).erster)));
  if (!z) return {};
  const { steuerklasse, faktor } = payslipMitarbeiter(e).lohn;
  return {
    kurzarbeit: {
      steuerklasse,
      faktor,
      leistungssatz: leistungssatz(e, z),
      ohneSteuer: z.ohneSteuer,
      sollStunden: z.sollStunden,
      ausfall: z.ausfall,
      krank: z.krank,
      ...(z.feiertag > 0 ? { feiertag: z.feiertag } : {}),
      ...(e.stundenlohn === null || e.arbeitszeit.length === 0 ? {} : { ohneLohn: stundenMitLohn(e, jahr, monat).ohne }),
      istZusatz: z.istZusatz,
      ...(z.soll === null ? {} : { soll: z.soll }),
    },
  };
}

export const gleicheWerte = (a: KurzarbeitErgebnis | null, b: KurzarbeitErgebnis | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    (["soll", "ist", "ausfall", "krank", "feiertag", "leistungssatz", "satzSoll", "satzIst", "kug", "krankengeld"] as const).every((k) => a[k] === b[k]));
