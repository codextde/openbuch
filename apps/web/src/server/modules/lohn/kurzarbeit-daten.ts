import { type KurzarbeitErgebnis, type KurzarbeitMonat, monatsgrenzen } from "@haben/core";
import { and, eq } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { payslipMitarbeiter } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";

export type KurzarbeitZeile = typeof kurzarbeitMonate.$inferSelect;

/** Erhöhter Leistungssatz mit einem Kinderfreibetrag ab 0,5 in den ELStAM oder der Bescheinigung der Agentur (Hinweise Kug, Nr. 12) */
export const leistungssatz = (e: Pick<Employee, "kinderfreibetraege">, z: Pick<KurzarbeitZeile, "erhoeht">): 1 | 2 =>
  z.erhoeht || e.kinderfreibetraege >= 500 ? 1 : 2;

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
      istZusatz: z.istZusatz,
      ...(z.soll === null ? {} : { soll: z.soll }),
    },
  };
}

export const gleicheWerte = (a: KurzarbeitErgebnis | null, b: KurzarbeitErgebnis | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    (["soll", "ist", "ausfall", "krank", "leistungssatz", "satzSoll", "satzIst", "kug", "krankengeld"] as const).every((k) => a[k] === b[k]));
