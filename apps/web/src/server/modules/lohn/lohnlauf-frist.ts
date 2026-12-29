import { monatsname } from "@haben/core";
import { db } from "../../db/index.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { beschaeftigteImMonat, payslipsImMonat } from "./payroll.ts";

export interface LohnlaufFrist {
  id: string;
  datum: string;
  titel: string;
  detail: string;
  erledigt: boolean;
  link: string;
}

/**
 * Erinnerung an den Lohnlauf zum eingestellten Tag, für den laufenden und den nächsten Monat. Erledigt, sobald jede
 * Abrechnung des Monats festgeschrieben ist.
 */
export async function lohnlaufFristen(heute: string): Promise<LohnlaufFrist[]> {
  const { erinnerungstag } = await loadLohnbetrieb();
  if (erinnerungstag === null) return [];
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];
  const fristen: LohnlaufFrist[] = [];
  for (const [j, m] of [[jahr, monat] as const, monat === 12 ? ([jahr + 1, 1] as const) : ([jahr, monat + 1] as const)]) {
    const [alle, payslips] = await Promise.all([beschaeftigteImMonat(j, m, db), payslipsImMonat(j, m, db)]);
    const faellig = alle.filter((e) => !vermerkImMonat(e, j, m));
    if (faellig.length === 0) continue;
    const offen = faellig.filter((e) => !payslips.some((p) => p.employeeId === e.id && p.lockedAt && !p.storno));
    const schluessel = `${j}-${String(m).padStart(2, "0")}`;
    fristen.push({
      id: `lohnlauf-${schluessel}`,
      datum: `${schluessel}-${String(erinnerungstag).padStart(2, "0")}`,
      titel: `Lohn ${monatsname(j, m)} abrechnen`,
      detail: offen.length > 0 ? `${offen.length} von ${faellig.length} noch nicht festgeschrieben` : "Alle Abrechnungen festgeschrieben",
      erledigt: offen.length === 0,
      link: `/lohn?jahr=${j}&monat=${m}`,
    });
  }
  return fristen;
}
