import { type AusgleichMonat, type Bundesland, grossbuchstabenU, type LohnabrechnungEingabe, nachDemNetto } from "@haben/core";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { jahresausgleiche } from "../../db/openbuch/lohn-steuer.ts";
import { zeitenMitU } from "./fehlzeiten.ts";
import type { Employee } from "./lohndaten.ts";

/* Was die Abrechnung für Dezember zum Lohnsteuer-Jahresausgleich braucht (jahresausgleich.ts): Wahl, übrige Monate, Unterbrechungen */

export async function ausgleichWahl(q: Db | Tx, employeeId: string, jahr: number): Promise<boolean> {
  const [zeile] = await q
    .select({ durchfuehren: jahresausgleiche.durchfuehren })
    .from(jahresausgleiche)
    .where(and(eq(jahresausgleiche.employeeId, employeeId), eq(jahresausgleiche.jahr, jahr)));
  return zeile?.durchfuehren ?? false;
}

export async function schreibeWahl(tx: Tx, employeeId: string, jahr: number, wahl: { durchfuehren: boolean; grund: string }): Promise<void> {
  const werte = { ...wahl, updatedAt: new Date() };
  await tx
    .insert(jahresausgleiche)
    .values({ employeeId, jahr, ...werte })
    .onConflictDoUpdate({ target: [jahresausgleiche.employeeId, jahresausgleiche.jahr], set: werte });
}

/** Festgeschriebene, nicht stornierte Monate vor Dezember */
export async function monateVorDezember(q: Db | Tx, employeeId: string, jahr: number): Promise<AusgleichMonat[]> {
  const p = schema.payslips;
  const zeilen = await q
    .select()
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, jahr), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  return zeilen
    .map((z) => z.payslips)
    .filter((z) => z.month < 12)
    .map((z) => ({ ...z, monat: z.month, stammdaten: z.mitarbeiter.lohn, zuschuss: nachDemNetto(z).zuschuss }));
}

/** Zahl der Großbuchstaben U im Jahr */
export const unterbrechungen = (e: Pick<Employee, "fehlzeiten" | "mitZuschuss" | "arbeitszeit" | "austritt">, jahr: number, land: Bundesland | null) =>
  grossbuchstabenU(jahr, zeitenMitU(e), e.arbeitszeit, land, e.austritt).length;

/** Eingabe der Abrechnung für Dezember, wenn die Person den Ausgleich bekommen soll */
export async function ausgleichImDezember(
  q: Db | Tx,
  e: Employee,
  jahr: number,
  monat: number,
  land: Bundesland,
): Promise<Pick<LohnabrechnungEingabe, "jahresausgleich">> {
  if (monat !== 12 || !(await ausgleichWahl(q, e.id, jahr))) return {};
  return { jahresausgleich: { monate: await monateVorDezember(q, e.id, jahr), unterbrechungen: unterbrechungen(e, jahr, land) } };
}
