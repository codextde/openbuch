import { type Cents, monatsname, type OffeneLohnkorrektur, VERRECHNUNG } from "@haben/core";
import { and, asc, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { lohnKorrekturen } from "../../db/openbuch/lohn-steuer.ts";
import { monatText } from "./bezuege.ts";

/* Unterschiede aus Korrekturen (korrektur.ts), die der nächste Lohn verrechnet, und wie viel davon schon in Abrechnungen steht */

export const korrekturBezeichnung = (jahr: number, monat: number) => `Korrektur aus ${monatsname(jahr, monat)}`;

/** Je Korrektur der Betrag, der in gültigen festgeschriebenen Abrechnungen verrechnet ist, ohne die des genannten Monats, und in welchen Monaten */
export async function verrechnet(q: Db | Tx, employeeId: string, ohne?: string): Promise<Map<string, { betrag: Cents; monate: string[] }>> {
  const p = schema.payslips;
  const zeilen = await q
    .select({ year: p.year, month: p.month, bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(
      and(
        eq(p.employeeId, employeeId),
        isNotNull(p.lockedAt),
        isNull(schema.payslipCancellations.id),
        sql`${p.bestandteile} @> ${JSON.stringify([{ lohnart: VERRECHNUNG.korrektur }])}::jsonb`,
      ),
    )
    .orderBy(asc(p.year), asc(p.month));
  const summen = new Map<string, { betrag: Cents; monate: string[] }>();
  for (const z of zeilen) {
    const monat = monatText(z.year, z.month);
    for (const b of monat === ohne ? [] : z.bestandteile) {
      if (!b.korrektur) continue;
      const bisher = summen.get(b.korrektur);
      summen.set(b.korrektur, { betrag: (bisher?.betrag ?? 0) + b.betrag, monate: [...(bisher?.monate ?? []), monat] });
    }
  }
  return summen;
}

/**
 * Was zu korrigierten Abrechnungen noch zu überweisen ist: getrennt ausgeglichen der Unterschied, mit dem nächsten Lohn nichts.
 * Fehlt eine Abrechnung, gilt ihre ganze Auszahlung.
 */
export async function nurUnterschied(q: Db | Tx, payslipIds: readonly string[]): Promise<Map<string, Cents>> {
  const k = lohnKorrekturen;
  const zeilen =
    payslipIds.length === 0
      ? []
      : await q
          .select()
          .from(k)
          .where(inArray(k.neuPayslipId, [...payslipIds]));
  return new Map(
    zeilen.filter((z) => z.verrechnung !== "offen").map((z) => [z.neuPayslipId!, z.verrechnung === "getrennt" ? Math.max(z.differenz.auszahlung, 0) : 0]),
  );
}

/** Was mit dem Lohn eines Monats zu verrechnen ist; eine Korrektur zählt nur, solange ihre neue Abrechnung gilt oder selbst korrigiert ist */
export async function offeneKorrekturen(q: Db | Tx, employeeId: string, jahr: number, monat: number): Promise<OffeneLohnkorrektur[]> {
  const k = lohnKorrekturen;
  const spaeter = alias(lohnKorrekturen, "spaeter");
  const m = monatText(jahr, monat);
  const zeilen = await q
    .select({ k })
    .from(k)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, k.neuPayslipId))
    .where(
      and(
        eq(k.employeeId, employeeId),
        eq(k.verrechnung, "naechster_lohn"),
        sql`${k.verrechnenAb} <= ${`${m}-01`}::date`,
        or(
          isNull(schema.payslipCancellations.id),
          exists(
            q
              .select({ id: spaeter.id })
              .from(spaeter)
              .where(and(eq(spaeter.altPayslipId, k.neuPayslipId), ne(spaeter.id, k.id), isNotNull(spaeter.neuPayslipId))),
          ),
        ),
      ),
    )
    .orderBy(asc(k.jahr), asc(k.monat), asc(k.createdAt));
  if (zeilen.length === 0) return [];
  const schon = await verrechnet(q, employeeId, m);
  return zeilen
    .map(({ k: z }) => ({
      id: z.id,
      bezeichnung: korrekturBezeichnung(z.jahr, z.monat),
      offen: z.differenz.auszahlung - (schon.get(z.id)?.betrag ?? 0),
    }))
    .filter((z) => z.offen !== 0);
}
