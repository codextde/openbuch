import { compactIban, ohneUnsichtbares } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";

/*
 * Was nach Lohn aussieht, obwohl es keine Abrechnung nennt: eine Überweisung oder ein Dauerauftrag an das Konto einer
 * angestellten Person, mit „Gehalt“ im Verwendungszweck oder als Gehalt gekennzeichnet. Wer das Recht „Lohn“ nicht hat, sieht es nicht.
 */

const IM_ZWECK = /(?<!be)lohn|gehalt|gehält|minijob|aushilfe|ausbildungsvergütung|salary|payroll/i;
/** Purpose Codes nach ISO 20022: Gehalt, Lohnabrechnung, Bonus, Provision */
const KENNZEICHEN = /<Cd>(?:SALA|PAYR|BONU|COMM)<\/Cd>/;

interface Verdacht {
  iban: string;
  zweck: string;
  pain?: string;
}

/** Zu jeder Zahlung, ob sie nach Lohn aussieht */
export async function siehtNachLohnAus(zahlungen: readonly Verdacht[]): Promise<boolean[]> {
  if (zahlungen.length === 0) return [];
  const rows = await db.execute<{ iban: string }>(sql`
    select iban from employees where iban <> '' union select mitarbeiter ->> 'iban' from payslips where coalesce(mitarbeiter ->> 'iban', '') <> ''`);
  const konten = new Set([...rows].map((r) => compactIban(r.iban)));
  return zahlungen.map(({ iban, zweck, pain }) => konten.has(compactIban(iban)) || IM_ZWECK.test(ohneUnsichtbares(zweck)) || KENNZEICHEN.test(pain ?? ""));
}
