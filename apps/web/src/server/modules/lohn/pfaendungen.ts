import { type Bestandteil, type Cents, type LohnPfaendung, monatsgrenzen, type VorsorgeAnteil, vorsorgeStand } from "@haben/core";
import { and, asc, eq, gte, isNotNull, isNull, lte, or } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { lohnVortraege } from "../../db/openbuch/lohnbezuege.ts";
import { pfaendungen } from "../../db/openbuch/lohn-vertraege.ts";
import { anDritteBezahlt, gegenstandDritter } from "./dritte-bezahlt.ts";
import type { Employee } from "./lohndaten.ts";

/*
 * Was Betriebsrente und Pfändungen aus den übrigen Monaten brauchen (docs/lohn-betriebsrente.md, docs/lohn-pfaendung.md): die im Jahr schon
 * genutzten Grenzen und was Gläubiger schon bekommen haben, beides aus den festgeschriebenen, nicht stornierten Abrechnungen.
 */

const festgeschrieben = (q: Db | Tx, employeeId: string) => {
  const p = schema.payslips;
  return q
    .select({ year: p.year, month: p.month, bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
};

/** Was die Betriebsrente im Jahr vor dem Monat von den Grenzen genutzt hat, mit dem Vortrag aus dem bisherigen Programm */
export async function vorsorgeStandVor(q: Db | Tx, e: Employee, year: number, month: number): Promise<VorsorgeAnteil | null> {
  if (e.vorsorge.length === 0) return null;
  const davor = (await festgeschrieben(q, e.id)).filter((a) => a.year === year && a.month < month);
  const stand = vorsorgeStand(davor.flatMap((a) => a.bestandteile));
  const v = lohnVortraege;
  const [vortrag] = await q
    .select({ werte: v.werte })
    .from(v)
    .where(and(eq(v.employeeId, e.id), eq(v.jahr, year), eq(v.art, "system")));
  const { bavNr63 = 0, bavGefoerdert = 0, bavFoerderbetrag = 0, bavSvFrei = bavNr63 + bavGefoerdert } = vortrag?.werte ?? {};
  return {
    arbeitgeber: stand.arbeitgeber + bavGefoerdert,
    nr63: stand.nr63 + bavNr63,
    gefoerdert: stand.gefoerdert + bavGefoerdert,
    foerderbetrag: stand.foerderbetrag + bavFoerderbetrag,
    svFrei: stand.svFrei + bavSvFrei,
  };
}

const anGlaeubiger = (bestandteile: readonly Bestandteil[], id: string): Cents =>
  bestandteile.reduce((s, b) => (b.dritte?.id === id ? s + b.dritte.betrag : s), 0);

/**
 * Was je Pfändung und Monat auf die Forderung zählt: einbehalten nach der gültigen Abrechnung oder, wenn es mehr ist, schon überwiesen.
 * So geht nach einer Korrektur nicht verloren, was der Gläubiger schon hat.
 */
async function stand(q: Db | Tx, employeeId: string, ids: readonly string[]) {
  const [feste, bezahlt] = await Promise.all([
    festgeschrieben(q, employeeId),
    anDritteBezahlt(
      q,
      ids.map((id) => `dritte:${id}:%`),
    ),
  ]);
  return (id: string) => {
    const monate = new Map(
      feste.map((a) => [gegenstandDritter(id, employeeId, a.year, a.month), { einbehalten: anGlaeubiger(a.bestandteile, id), angerechnet: 0 }]),
    );
    for (const [gegenstand] of bezahlt)
      if (gegenstand.startsWith(`dritte:${id}:`) && !monate.has(gegenstand)) monate.set(gegenstand, { einbehalten: 0, angerechnet: 0 });
    for (const [gegenstand, m] of monate) m.angerechnet = Math.max(m.einbehalten, bezahlt.get(gegenstand) ?? 0);
    return monate;
  };
}
const summe = (betraege: readonly Cents[]): Cents => betraege.reduce((s, b) => s + b, 0);

/** Pfändungen für die Abrechnung eines Monats; auf die Restforderung zählen alle anderen festgeschriebenen Monate */
export async function pfaendungenVon(q: Db | Tx, employeeId: string, year: number, month: number): Promise<LohnPfaendung[]> {
  const { erster } = monatsgrenzen(year, month);
  const p = pfaendungen;
  const zeilen = await q
    .select()
    .from(p)
    .where(and(eq(p.employeeId, employeeId), lte(p.ab, erster), or(isNull(p.bis), gte(p.bis, erster))))
    .orderBy(asc(p.zugestelltAm), asc(p.zugestelltUm), asc(p.createdAt));
  if (zeilen.length === 0) return [];
  const proMonat = await stand(
    q,
    employeeId,
    zeilen.map((z) => z.id),
  );
  const andere = (id: string) =>
    summe([...proMonat(id)].filter(([gegenstand]) => gegenstand !== gegenstandDritter(id, employeeId, year, month)).map(([, m]) => m.angerechnet));
  return zeilen
    .map((z) => ({
      ...{ id: z.id, art: z.art, glaeubiger: z.glaeubiger, unterhaltspflichten: z.unterhaltspflichten },
      ...{ zugestelltAm: z.zugestelltAm, zugestelltUm: z.zugestelltUm, freibetrag: z.freibetrag, betrag: z.betrag },
      offen: z.forderung === null ? null : Math.max(z.forderung - andere(z.id), 0),
    }))
    .filter((z) => z.offen !== 0);
}

/** Wer eine Pfändung hat, auch eine abgelaufene; bei ihnen fragt der Dialog für Bezüge nach Unpfändbarem */
export async function mitPfaendung(q: Db | Tx = db): Promise<ReadonlySet<string>> {
  return new Set((await q.selectDistinct({ id: pfaendungen.employeeId }).from(pfaendungen)).map((z) => z.id));
}

export type PfaendungStand = Omit<typeof pfaendungen.$inferSelect, "createdAt" | "updatedAt" | "employeeId"> & {
  /** Laut festgeschriebenen Abrechnungen einbehalten, und wie viele es sind */
  einbehalten: Cents;
  abrechnungen: number;
  /** Zählt auf die Forderung: einbehalten oder, nach einer Korrektur, schon mehr überwiesen */
  angerechnet: Cents;
};

/** Pfändungen einer Person mit dem Stand, in der Reihenfolge ihres Rangs */
export async function pfaendungenDerPerson(q: Db | Tx, employeeId: string): Promise<PfaendungStand[]> {
  const p = pfaendungen;
  const zeilen = await q.select().from(p).where(eq(p.employeeId, employeeId)).orderBy(asc(p.zugestelltAm), asc(p.zugestelltUm), asc(p.createdAt));
  if (zeilen.length === 0) return [];
  const proMonat = await stand(
    q,
    employeeId,
    zeilen.map((z) => z.id),
  );
  return zeilen.map(({ createdAt: _, updatedAt: __, employeeId: ___, ...z }) => {
    const monate = [...proMonat(z.id).values()];
    return {
      ...z,
      einbehalten: summe(monate.map((m) => m.einbehalten)),
      abrechnungen: monate.filter((m) => m.einbehalten > 0).length,
      angerechnet: summe(monate.map((m) => m.angerechnet)),
    };
  });
}
