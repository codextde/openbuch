import { type DienstwagenFahrten, monatsgrenzen, wagenBrauchtFahrten } from "@haben/core";
import { and, eq, gte, lte } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { dienstwagenFahrten } from "../../db/openbuch/lohn-fahrzeuge.ts";
import type { Employee } from "./lohndaten.ts";

/*
 * Fahrten mit dem Dienstwagen je Monat (docs/lohn-dienstwagen.md): Bei der Einzelbewertung nennt die Person jeden Monat die Tage mit
 * Datum (BMF v. 3.3.2022, Rn. 13 Buchst. a), beim Fahrtenbuch kommen die Kilometer aus dem Buch. Ohne Eintrag wird der Monat nicht
 * abgerechnet; keine Fahrten sind ein Eintrag ohne Tage.
 */

export interface FahrtenStand {
  art: "fahrten" | "fahrtenbuch";
  /** Eintrag des Monats; null, solange nichts gemeldet ist */
  eintrag: Pick<DienstwagenFahrten, "tage" | "kmPrivat" | "kmWege"> | null;
  /** Tage mit einem Weg in den Monaten davor im selben Jahr */
  vorher: number;
}

/** Was für den Dienstwagen in einem Monat eingetragen ist; null, wenn seine Bewertung keine Fahrten braucht */
export async function fahrtenStand(q: Db | Tx, e: Employee, year: number, month: number): Promise<FahrtenStand | null> {
  const art = wagenBrauchtFahrten(e.dienstwagen);
  if (!art) return null;
  const { erster } = monatsgrenzen(year, month);
  const f = dienstwagenFahrten;
  const zeilen = await q
    .select({ monat: f.monat, tage: f.tage, kmPrivat: f.kmPrivat, kmWege: f.kmWege })
    .from(f)
    .where(and(eq(f.employeeId, e.id), gte(f.monat, monatsgrenzen(year, 1).erster), lte(f.monat, erster)));
  const imMonat = zeilen.find((z) => z.monat === erster);
  return {
    art,
    eintrag: imMonat ? { tage: imMonat.tage, kmPrivat: imMonat.kmPrivat, kmWege: imMonat.kmWege } : null,
    vorher: zeilen.reduce((s, z) => (z.monat < erster ? s + z.tage.length : s), 0),
  };
}

/** Fahrten für die Abrechnung */
export async function fahrtenImMonat(q: Db | Tx, e: Employee, year: number, month: number): Promise<DienstwagenFahrten | null> {
  const stand = await fahrtenStand(q, e, year, month);
  return stand?.eintrag ? { ...stand.eintrag, vorher: stand.vorher } : null;
}
