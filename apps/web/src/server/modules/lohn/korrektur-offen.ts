import { type Cents, monatsname, type OffeneLohnkorrektur, VERRECHNUNG } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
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
 * Eine Korrektur zählt, solange die letzte Abrechnung ihrer Kette gilt: ihre neue oder die der Korrektur danach. Nach einem
 * einfachen Storno steht der ganze Betrag wieder in der neu gerechneten Abrechnung des Monats.
 */
export const KORREKTUR_ZAEHLT = sql<boolean>`openbuch_lohn_korrekturen.id in (
  with recursive kette(id, alt) as (
    select g.id, g.alt_payslip_id from openbuch_lohn_korrekturen g
     where g.neu_payslip_id is not null and not exists (select 1 from payslip_cancellations c where c.payslip_id = g.neu_payslip_id)
    union select v.id, v.alt_payslip_id from openbuch_lohn_korrekturen v join kette on v.neu_payslip_id = kette.alt)
  select id from kette)`;

/** Je Korrektur, was davon in gültigen Abrechnungen verrechnet ist */
async function schonVerrechnet(q: Db | Tx, zeilen: readonly { employeeId: string }[]): Promise<Map<string, Cents>> {
  const schon = new Map<string, Cents>();
  for (const id of new Set(zeilen.map((z) => z.employeeId))) for (const [korrektur, { betrag }] of await verrechnet(q, id)) schon.set(korrektur, betrag);
  return schon;
}

/**
 * Je Person und Monat (`<Person>:JJJJ-MM`), was der Lohn eines anderen Monats verrechnet und dort zu zahlen ist: der ganze
 * Unterschied, solange der nächste Lohn ihn verrechnet. Zählt die Korrektur nach einem Storno nicht mehr oder gleicht sie den Rest
 * getrennt aus, bleibt, was schon verrechnet ist.
 */
export async function verschobeneBetraege(q: Db | Tx): Promise<Map<string, Cents>> {
  const k = lohnKorrekturen;
  const zeilen = await q
    .select({
      id: k.id,
      employeeId: k.employeeId,
      jahr: k.jahr,
      monat: k.monat,
      differenz: k.differenz,
      ganz: sql<boolean>`${k.verrechnung} = 'naechster_lohn' and ${KORREKTUR_ZAEHLT}`,
    })
    .from(k)
    .where(isNotNull(k.neuPayslipId));
  const schon = await schonVerrechnet(
    q,
    zeilen.filter((z) => !z.ganz),
  );
  const summen = new Map<string, Cents>();
  for (const z of zeilen) {
    const key = `${z.employeeId}:${monatText(z.jahr, z.monat)}`;
    summen.set(key, (summen.get(key) ?? 0) + (z.ganz ? z.differenz.auszahlung : (schon.get(z.id) ?? 0)));
  }
  return summen;
}

/** Monate mit einer gültigen Korrektur, deren Unterschied nicht mit einem anderen Lohn verrechnet wird */
export function getrennteKorrekturmonate(q: Db | Tx = db): Promise<{ year: number; month: number }[]> {
  const k = lohnKorrekturen;
  return q
    .selectDistinct({ year: k.jahr, month: k.monat })
    .from(k)
    .where(and(inArray(k.verrechnung, ["getrennt", "offen"]), sql`(${k.differenz} ->> 'auszahlung')::bigint > 0`, KORREKTUR_ZAEHLT));
}

/** Was ein nächster Lohn noch verrechnet: Um so viel liegt der Saldo der Lohnverbindlichkeiten über dem, was jetzt zu zahlen ist, oder darunter (negativ) */
export async function nochZuVerrechnen(q: Db | Tx): Promise<Cents> {
  const k = lohnKorrekturen;
  const zeilen = await q
    .select({ id: k.id, employeeId: k.employeeId, differenz: k.differenz })
    .from(k)
    .where(and(eq(k.verrechnung, "naechster_lohn"), KORREKTUR_ZAEHLT));
  const schon = await schonVerrechnet(q, zeilen);
  return zeilen.reduce((summe, z) => summe + z.differenz.auszahlung - (schon.get(z.id) ?? 0), 0);
}

/** Was mit dem Lohn eines Monats zu verrechnen ist */
export async function offeneKorrekturen(q: Db | Tx, employeeId: string, jahr: number, monat: number): Promise<OffeneLohnkorrektur[]> {
  const k = lohnKorrekturen;
  const m = monatText(jahr, monat);
  const zeilen = await q
    .select({ k })
    .from(k)
    .where(and(eq(k.employeeId, employeeId), eq(k.verrechnung, "naechster_lohn"), sql`${k.verrechnenAb} <= ${`${m}-01`}::date`, KORREKTUR_ZAEHLT))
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
