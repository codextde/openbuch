import { type Bestandteil, type Jahresstand, kalenderjahr, monatsname } from "@haben/core";
import { and, asc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { LohnError } from "./employees.ts";
import { type Employee, ladeLohndaten } from "./lohndaten.ts";

/*
 * Einmalzahlung neben dem laufenden Lohn: Steuer (§ 39b Abs. 3 EStG) und Beiträge (§ 23a SGB IV) hängen am Stand des Jahres,
 * also an allen Monaten davor. Fehlt einer, lässt sich die Einmalzahlung nicht rechnen.
 */

export interface Einmalzahlung {
  bezeichnung: string;
  betrag: number;
  /** Arbeitslohn früherer Arbeitgeber dieses Jahres nach der Lohnsteuerbescheinigung; null: nicht angegeben */
  vorarbeitgeber: number | null;
}

/** Laufendes Entgelt einer Abrechnung, ohne Einmalzahlung */
export const laufendesEntgelt = (p: { bestandteile: Bestandteil[] }): number => p.bestandteile.filter((b) => b.laufend).reduce((s, b) => s + b.betrag, 0);

/** Einmalzahlung einer Abrechnung, null ohne */
export function einmalzahlungVon(p: { bestandteile: Bestandteil[] }): Einmalzahlung | null {
  const b = p.bestandteile.find((x) => !x.laufend);
  return b ? { bezeichnung: b.bezeichnung, betrag: b.betrag, vorarbeitgeber: b.vorarbeitgeber ?? null } : null;
}

const aufzaehlung = (year: number, monate: number[]) => monate.map((m) => monatsname(year, m)).join(", ");

/** Einmalzahlung mit dem Stand des Jahres vor dem Monat, für `lohnabrechnung` */
export async function mitJahresstand(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  einmal: Einmalzahlung,
  vermerk: (monat: number) => LohnVermerk | null,
): Promise<{ bezeichnung: string; betrag: number; vorarbeitgeber?: number; jahr: Jahresstand }> {
  const p = schema.payslips;
  const abrechnungen = await q
    .select({ month: p.month, mitarbeiter: p.mitarbeiter, bestandteile: p.bestandteile, steuerBrutto: p.steuerBrutto, sv: p.sv })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, e.id), eq(p.year, year), lt(p.month, month), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.month));
  const imJahrEingetreten = kalenderjahr(e.eintritt) === year;
  const ersterMonat = imJahrEingetreten ? Number(e.eintritt.slice(5, 7)) : 1;
  const davor = Array.from({ length: Math.max(month - ersterMonat, 0) }, (_, i) => ersterMonat + i);
  const fehlend = davor.filter((m) => !abrechnungen.some((a) => a.month === m) && vermerk(m)?.grund !== "ruhend");
  if (fehlend.length > 0) {
    throw new LohnError(
      `Für die Einmalzahlung fehlen festgeschriebene Abrechnungen: ${aufzaehlung(year, fehlend)}. Von ihnen hängen Steuer und Beiträge ab. Wurden sie anderswo gerechnet, rechne auch die Einmalzahlung dort.`,
    );
  }
  if (abrechnungen.some((a) => a.mitarbeiter.lohn.art !== e.art)) {
    throw new LohnError("Im selben Jahr hat die Beschäftigungsart gewechselt. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  if ((await ladeLohndaten(q, [e.id])).angaben(e.id)?.vorherigeBeschaeftigungId && imJahrEingetreten) {
    throw new LohnError("Nach einem Wiedereintritt im selben Jahr zählt die frühere Beschäftigung mit. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  const vorarbeitgeber = einmal.vorarbeitgeber ?? abrechnungen.map((a) => einmalzahlungVon(a)?.vorarbeitgeber).find((n) => typeof n === "number");
  if (vorarbeitgeber === undefined && e.art !== "minijob" && ersterMonat > 1) {
    throw new LohnError(
      `Der Eintritt war erst im ${monatsname(year, ersterMonat)}. Trag den Arbeitslohn früherer Arbeitgeber aus der Lohnsteuerbescheinigung ${year} ein, 0 ohne früheren Arbeitgeber.`,
    );
  }
  const summe = (f: (a: (typeof abrechnungen)[number]) => number) => abrechnungen.reduce((s, a) => s + f(a), 0);
  return {
    bezeichnung: einmal.bezeichnung,
    betrag: einmal.betrag,
    ...(vorarbeitgeber === undefined ? {} : { vorarbeitgeber }),
    jahr: {
      monate: abrechnungen.length,
      arbeitslohn: summe((a) => a.steuerBrutto),
      freibetrag: summe((a) => a.mitarbeiter.lohn.freibetrag ?? 0),
      hinzurechnung: summe((a) => a.mitarbeiter.lohn.hinzurechnung ?? 0),
      beitragspflichtig: {
        kv: summe((a) => a.sv.bemessung.kvPv),
        pv: summe((a) => a.sv.bemessung.pv ?? a.sv.bemessung.kvPv),
        rvAv: summe((a) => a.sv.bemessung.rvAv),
      },
      einmalig: summe((a) => einmalzahlungVon(a)?.betrag ?? 0),
    },
  };
}
