import {
  beitragsfreiNachAustritt,
  type Bestandteil,
  currentMonth,
  istZuschlag,
  type SvAbrechnung,
  type SvPerson,
  type SvVortrag,
  type UvTarifstelle,
  type UvZuordnung,
} from "@haben/core";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { stundenImMonat } from "./arbeitsstunden.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { payslipMitarbeiter } from "./employees.ts";
import { type EmployeeRow, ladeLohndaten } from "./lohndaten.ts";
import { ladeFeiertage } from "./lohnbetrieb.ts";
import { ladeUv } from "./unfallversicherung.ts";
import { ladeVortraege } from "./vortraege.ts";

/*
 * Was die Ausfüllliste für das SV-Meldeportal (Modul sv-meldungen) aus dem Lohn braucht, nur lesend: Mitarbeiter mit
 * ihren aktuellen Stammdaten, festgeschriebene und nicht stornierte Abrechnungen mit dem Stand, mit dem sie gerechnet
 * sind, und die Zahltage der Lohnläufe.
 */

export interface SvMitarbeiter {
  id: string;
  /** Stand des laufenden Monats */
  person: SvPerson;
  imMonat: (jahr: number, monat: number) => SvPerson;
  /** Warum der Monat keinen Lohn in Haben hat: extern abgerechnet oder ruhend; null mit Lohn */
  ohneLohn: (jahr: number, monat: number) => LohnVermerk["grund"] | null;
  /** Was das bisherige Programm im Jahr abgerechnet hat */
  vortrag: (jahr: number) => SvVortrag | null;
  /** Arbeitsstunden aus der festgeschriebenen Abrechnung des Monats in Hundertsteln; null ohne Arbeitszeit */
  stunden: (jahr: number, monat: number) => number | null;
  /** Aufgezeichnete Stunden des Jahres in Hundertsteln */
  stundenJahr: (jahr: number) => number | null;
  uvZuordnungen: UvZuordnung[];
}

export interface SvLohnDaten {
  mitarbeiter: SvMitarbeiter[];
  abrechnungen: (SvAbrechnung & { employeeId: string })[];
  zahltage: string[];
  /** Monat des ersten Lohnlaufs in Haben, JJJJ-MM; null ohne Lohnlauf */
  ersterLohnlauf: string | null;
  tarifstellen: UvTarifstelle[];
}

const freieZuschlaege = (bestandteile: readonly Bestandteil[]) =>
  bestandteile.filter((b) => !b.svPflichtig && istZuschlag(b.lohnart)).reduce((s, b) => s + b.betrag, 0);

export async function svLohnDaten(q: Db | Tx = db): Promise<SvLohnDaten> {
  const [employees, payslips, runs] = await Promise.all([
    q.select().from(schema.employees).orderBy(asc(schema.employees.personalnummer)),
    q
      // Ohne PDF: nur die Spalten, die die Liste braucht
      .select({
        employeeId: schema.payslips.employeeId,
        year: schema.payslips.year,
        month: schema.payslips.month,
        mitarbeiter: schema.payslips.mitarbeiter,
        svBrutto: schema.payslips.svBrutto,
        sv: schema.payslips.sv,
        bestandteile: schema.payslips.bestandteile,
      })
      .from(schema.payslips)
      .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
      .where(and(isNotNull(schema.payslips.lockedAt), isNull(schema.payslipCancellations.id)))
      .orderBy(asc(schema.payslips.year), asc(schema.payslips.month)),
    q.select({ zahltag: schema.payrollRuns.zahltag, year: schema.payrollRuns.year, month: schema.payrollRuns.month }).from(schema.payrollRuns),
  ]);
  const daten = await ladeLohndaten(
    q,
    employees.map((e) => e.id),
  );
  const vortraege = await ladeVortraege(
    q,
    employees.map((e) => e.id),
  );
  const [feiertage, uv] = await Promise.all([ladeFeiertage(q), ladeUv(q)]);
  const { year, month } = currentMonth();
  const person =
    (e: EmployeeRow) =>
    (jahr: number, monat: number): SvPerson => {
      const angaben = daten.angaben(e.id);
      return { ...payslipMitarbeiter(daten.imMonat(e, jahr, monat)), ...(angaben ? { angaben, kinder: angaben.kinder, rvAntragAm: angaben.rvAntragAm } : {}) };
    };
  const stunden = (e: EmployeeRow) => (jahr: number, monat: number) => {
    const p = payslips.find((x) => x.employeeId === e.id && x.year === jahr && x.month === monat);
    return p ? stundenImMonat({ jahr, monat, bestandteile: p.bestandteile, e: daten.imMonat(e, jahr, monat) }, feiertage) : 0;
  };
  return {
    mitarbeiter: employees.map((e) => ({
      id: e.id,
      person: person(e)(year, month),
      imMonat: person(e),
      ohneLohn: (jahr, monat) => vermerkImMonat(e, jahr, monat)?.grund ?? null,
      stunden: stunden(e),
      stundenJahr: (jahr) => uv.stunden.find((s) => s.employeeId === e.id && s.jahr === jahr)?.stunden ?? null,
      uvZuordnungen: uv.zuordnungen.filter((z) => z.employeeId === e.id),
      vortrag: (jahr) => {
        const v = vortraege.find((x) => x.employeeId === e.id && x.jahr === jahr && x.art === "system");
        const { svRvAv, uvEntgelt, uvStunden } = v?.werte ?? {};
        return v ? { bisMonat: v.bisMonat!, rvEntgelt: svRvAv ?? null, uvEntgelt: uvEntgelt ?? null, uvStunden: uvStunden ?? null } : null;
      },
    })),
    abrechnungen: payslips.map((p) => {
      const beitragsfrei = beitragsfreiNachAustritt(p.mitarbeiter.lohn.austritt, p.year, p.month) ? p.svBrutto : 0;
      return {
        employeeId: p.employeeId,
        jahr: p.year,
        monat: p.month,
        person: p.mitarbeiter,
        svBrutto: p.svBrutto - beitragsfrei,
        nurUnfall: freieZuschlaege(p.bestandteile) + beitragsfrei,
        sv: p.sv,
      };
    }),
    zahltage: runs.map((r) => r.zahltag),
    ersterLohnlauf: runs.map((r) => `${r.year}-${String(r.month).padStart(2, "0")}`).sort()[0] ?? null,
    tarifstellen: uv.tarifstellen,
  };
}
