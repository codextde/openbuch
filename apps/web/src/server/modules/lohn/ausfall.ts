import { ausfallInKrankheit, type Ausfallstunden, formatHundredths, LOHNARTEN, monatsgrenzen } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { kurzarbeitMonate } from "../../db/openbuch/lohn-kurzarbeit.ts";
import { ausfallImMonat } from "./abwesenheit-daten.ts";
import { ersetzeImMonat } from "./bezuege-speichern.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { type Employee, imMonat } from "./lohndaten.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { beschaeftigteImMonat, payslipsImMonat } from "./payroll.ts";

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
  /** Um die Stunden gekürzt, die bei Kurzarbeit auch an den kranken Tagen ausfallen */
  kurzarbeit?: true;
}

type Kurzarbeit = Pick<typeof kurzarbeitMonate.$inferSelect, "employeeId" | "sollStunden" | "ausfall" | "krank" | "feiertag">;

async function kurzarbeitIm(q: Db | Tx, ids: readonly string[], jahr: number, monat: number): Promise<Kurzarbeit[]> {
  return q
    .select()
    .from(kurzarbeitMonate)
    .where(and(eq(kurzarbeitMonate.monat, monatsgrenzen(jahr, monat).erster), inArray(kurzarbeitMonate.employeeId, [...ids])));
}

/**
 * Lohnfortzahlung bei Kurzarbeit nur für Stunden, die nicht ausfallen (§ 4 Abs. 3 EFZG). Wie viele das sind, weiß die
 * Arbeitszeiterfassung: Was möglich ist, bleibt stehen, sonst schlägt OpenBuch den Anteil vor.
 */
function krankenlohn(a: Ausfall, stunden: Ausfallstunden, k: Kurzarbeit | undefined): Ausfall[] {
  if (!k || a.stunden === 0) return a.stunden === a.eingetragen ? [] : [a];
  if (a.eingetragen > 0 && a.eingetragen <= a.stunden && a.eingetragen >= a.stunden - k.ausfall - k.krank) return [];
  const { feiertagslohn = 0, urlaubslohn = 0, freistellung = 0 } = stunden;
  const bleibt = a.stunden - ausfallInKrankheit(k, { krank: a.stunden, voll: feiertagslohn + urlaubslohn + freistellung });
  return bleibt === a.eingetragen ? [] : [{ ...a, stunden: bleibt, kurzarbeit: true }];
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
  const kurz = await kurzarbeitIm(q, [...soll.keys()], jahr, monat);
  const angaben = (await angabenVon(q, [...soll.keys()])).filter((a) => gilt(a, monatText(jahr, monat)));
  return new Map(
    [...soll].map(([id, stunden]) => [
      id,
      ARTEN.map((lohnart) => ({
        lohnart,
        // Feiertage mit Lohn in Höhe des Kurzarbeitergeldes rechnet die Abrechnung selbst
        stunden: Math.max((stunden[lohnart] ?? 0) - (lohnart === "feiertagslohn" ? (kurz.find((k) => k.employeeId === id)?.feiertag ?? 0) : 0), 0),
        eingetragen: angaben.filter((a) => a.employeeId === id && a.lohnart === lohnart).reduce((s, a) => s + (a.menge ?? 0), 0),
      })).flatMap((a) =>
        a.lohnart === "krankenlohn"
          ? krankenlohn(
              a,
              stunden,
              kurz.find((k) => k.employeeId === id),
            )
          : a.stunden === a.eingetragen
            ? []
            : [a],
      ),
    ]),
  );
}

const KURZARBEIT = " Bei Kurzarbeit nur für den Anteil der Stunden, der an den kranken Tagen nicht ausfällt; kennst du ihn genau, trag ihn selbst ein.";

export const ausfallText = (liste: readonly Ausfall[]): string =>
  `Laut Arbeitszeit und Abwesenheiten bezahlt: ${liste.map((a) => `${LOHNARTEN[a.lohnart].name} ${formatHundredths(a.stunden)} Std. (eingetragen ${formatHundredths(a.eingetragen)})`).join(", ")}.${liste.some((a) => a.kurzarbeit) ? KURZARBEIT : ""}`;

export const ausfallSchema = z.object({ employeeId: z.uuid(), jahr: z.number().int().min(2000).max(2100), monat: z.number().int().min(1).max(12) });

/** Trägt die gerechneten Stunden ein, an Stelle der bisherigen für diesen Monat */
export async function ausfallUebernehmen(actor: string, input: z.input<typeof ausfallSchema>): Promise<void> {
  const { employeeId, jahr, monat } = ausfallSchema.parse(input);
  await withActor(actor, async (tx) => {
    const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    const [e] = await imMonat(tx, rows, jahr, monat);
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const offen = (await ausfallOffen(tx, [e], jahr, monat)).get(employeeId) ?? [];
    if (offen.length === 0) return;
    await ersetzeImMonat(
      tx,
      employeeId,
      monatText(jahr, monat),
      offen.map((a) => ({ lohnart: a.lohnart, feld: "menge", wert: a.stunden })),
    );
  });
}
