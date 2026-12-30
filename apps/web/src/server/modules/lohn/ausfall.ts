import { type Ausfallstunden, formatHundredths, LOHNARTEN, monatsgrenzen } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { lohnangaben } from "../../db/openbuch/lohnbezuege.ts";
import { ausfallImMonat } from "./abwesenheit-daten.ts";
import { saveLohnangabe } from "./bezuege-speichern.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { type Employee, imMonat } from "./lohndaten.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { beschaeftigteImMonat, entwuerfeNeuRechnen, payslipsImMonat } from "./payroll.ts";

/*
 * Bezahlte Stunden ohne Arbeit beim Stundenlohn: OpenBuch rechnet sie aus Feiertagen und Abwesenheiten aus und zeigt, wo die
 * eingetragenen abweichen. Eintragen tut es sie erst auf Klick.
 */

type AusfallArt = keyof Ausfallstunden;
const ARTEN: AusfallArt[] = ["feiertagslohn", "urlaubslohn", "krankenlohn", "freistellung"];

export interface Ausfall {
  lohnart: AusfallArt;
  /** Hundertstelstunden laut Arbeitszeit */
  stunden: number;
  eingetragen: number;
}

/** Für die Seite Lohn: die Abweichungen aller, deren Monat noch nicht festgeschrieben ist */
export async function ausfallDesMonats(jahr: number, monat: number): Promise<{ employeeId: string; offen: Ausfall[] }[]> {
  const fest = (await payslipsImMonat(jahr, monat, db)).filter((p) => p.lockedAt && !p.storno).map((p) => p.employeeId);
  const personen = (await beschaeftigteImMonat(jahr, monat, db)).filter((e) => !fest.includes(e.id) && !vermerkImMonat(e, jahr, monat));
  return [...(await ausfallOffen(db, personen, jahr, monat))].filter(([, offen]) => offen.length > 0).map(([employeeId, offen]) => ({ employeeId, offen }));
}

/** Je Person, wo eingetragene und gerechnete Stunden auseinandergehen */
export async function ausfallOffen(q: Db | Tx, personen: readonly Employee[], jahr: number, monat: number): Promise<Map<string, Ausfall[]>> {
  const soll = await ausfallImMonat(q, personen, jahr, monat);
  if (soll.size === 0) return new Map();
  const angaben = (await angabenVon(q, [...soll.keys()])).filter((a) => gilt(a, monatText(jahr, monat)));
  return new Map(
    [...soll].map(([id, stunden]) => [
      id,
      ARTEN.map((lohnart) => ({
        lohnart,
        stunden: stunden[lohnart] ?? 0,
        eingetragen: angaben.filter((a) => a.employeeId === id && a.lohnart === lohnart).reduce((s, a) => s + (a.menge ?? 0), 0),
      })).filter((a) => a.stunden !== a.eingetragen),
    ]),
  );
}

export const ausfallText = (liste: readonly Ausfall[]): string =>
  `Laut Arbeitszeit und Abwesenheiten bezahlt: ${liste.map((a) => `${LOHNARTEN[a.lohnart].name} ${formatHundredths(a.stunden)} Std. (eingetragen ${formatHundredths(a.eingetragen)})`).join(", ")}.`;

export const ausfallSchema = z.object({ employeeId: z.uuid(), jahr: z.number().int().min(2000).max(2100), monat: z.number().int().min(1).max(12) });

/** Trägt die gerechneten Stunden ein, an Stelle der bisherigen für diesen Monat */
export async function ausfallUebernehmen(actor: string, input: z.input<typeof ausfallSchema>): Promise<void> {
  const { employeeId, jahr, monat } = ausfallSchema.parse(input);
  const { erster } = monatsgrenzen(jahr, monat);
  await withActor(actor, async (tx) => {
    const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    const [e] = await imMonat(tx, rows, jahr, monat);
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const offen = (await ausfallOffen(tx, [e], jahr, monat)).get(employeeId) ?? [];
    if (offen.length === 0) return;
    const l = lohnangaben;
    const alt = and(
      eq(l.employeeId, employeeId),
      eq(l.von, erster),
      eq(l.intervall, "einmal"),
      inArray(
        l.lohnart,
        offen.map((a) => a.lohnart),
      ),
    );
    await tx.delete(l).where(alt);
    for (const { lohnart, stunden } of offen.filter((a) => a.stunden > 0)) {
      await saveLohnangabe(tx, { employeeId, lohnart, von: monatText(jahr, monat), menge: stunden });
    }
    await entwuerfeNeuRechnen(tx, employeeId, erster);
  });
}
