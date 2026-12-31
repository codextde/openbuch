import { istStundenlohn, kalenderjahr, mitDienstwagen, type MinijobJahr, type RegelmaessigeBezuege, regelmaessigeBezuege } from "@haben/core";
import { and, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { angabenVon, monatText, postenVon } from "./bezuege.ts";
import { einmaligesVon } from "./jahresstand.ts";
import type { Employee } from "./lohndaten.ts";

/* Was über den einzelnen Monat hinaus für Minijob und Midijob zählt: wiederkehrende Bezüge und das Kalenderjahr eines Minijobs */

/** Wiederkehrende Bezüge, die zum regelmäßigen Entgelt gehören; undefined ohne welche */
export async function regelmaessigeVon(q: Db | Tx, e: Employee, year: number, month: number): Promise<RegelmaessigeBezuege | undefined> {
  const angaben = (await angabenVon(q, [e.id])).filter((a) => a.intervall !== "einmal" && !istStundenlohn(a.lohnart));
  if (angaben.length === 0) return undefined;
  const eingaben = [];
  for (const a of angaben) {
    eingaben.push({ posten: await postenVon(q, e, a), von: a.von.slice(0, 7), bis: a.bis?.slice(0, 7) ?? null, intervall: a.intervall });
  }
  return regelmaessigeBezuege(eingaben, monatText(year, month));
}

/**
 * Minijob im Kalenderjahr: beitragspflichtiges Entgelt der abgerechneten Monate, für Monate ohne Abrechnung und für unvorhersehbar
 * überschrittene der übliche Lohn; ruhende Monate und solche mit anderer Beschäftigungsart zählen nicht
 */
export async function minijobJahr(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  vermerk: (jahr: number, monat: number) => LohnVermerk | null,
  regelmaessig: RegelmaessigeBezuege | undefined,
): Promise<MinijobJahr> {
  const p = schema.payslips;
  const abrechnungen = await q
    .select({ month: p.month, mitarbeiter: p.mitarbeiter, svBrutto: p.svBrutto, sv: p.sv, bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, e.id), eq(p.year, year), lt(p.month, month), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  const erster = kalenderjahr(e.eintritt) === year ? Number(e.eintritt.slice(5, 7)) : 1;
  const letzter = e.austritt !== null && kalenderjahr(e.austritt) === year ? Number(e.austritt.slice(5, 7)) : 12;
  const mitLohn = Array.from({ length: Math.max(letzter - erster + 1, 0) }, (_, i) => erster + i).filter((m) => vermerk(year, m)?.grund !== "ruhend");
  const ueblich = e.monatsgehalt + (mitDienstwagen(regelmaessig, { fahrraeder: e.fahrraeder, vorsorge: e.vorsorge, vwl: e.vwl }, year, month)?.monatlich ?? 0);
  const davor = mitLohn
    .filter((m) => m < month)
    .map((m) => abrechnungen.find((a) => a.month === m) ?? null)
    .filter((a) => a === null || (a.mitarbeiter.lohn.art === "minijob" && !a.mitarbeiter.lohn.kurzfristig));
  const rest = mitLohn.filter((m) => m > month).length;
  return {
    bisher: davor.reduce((s, a) => s + (a && !a.sv.ueberschreitung ? a.svBrutto : ueblich), 0),
    einmalig: davor.reduce((s, a) => s + ((a && einmaligesVon(a)?.betrag) || 0), 0),
    monate: davor.length + 1 + rest,
    rest,
  };
}
