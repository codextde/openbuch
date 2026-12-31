import { type ArbeitswegMonat, kalenderjahrZeitraum } from "@haben/core";
import { and, asc, between, eq, gt, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { arbeitswege, arbeitswegJahre } from "../../db/openbuch/arbeitsweg.ts";
import type { FahrzeugWahl } from "./eingabe.ts";
import { wegeFahrzeuge, type WegeFahrzeug } from "./fahrzeuge.ts";

const storno = alias(arbeitswegJahre, "storno");

export type Jahresbuchung = typeof arbeitswegJahre.$inferSelect;

/** Weder ein Storno noch storniert */
const gueltig = () =>
  and(isNull(arbeitswegJahre.reversesId), notExists(db.select({ eins: sql`1` }).from(storno).where(eq(storno.reversesId, arbeitswegJahre.id))));

type Verweis = Pick<Jahresbuchung, "assetId" | "leasedVehicleId" | "vehicleId">;

export const verweisAuf = ({ art, id }: FahrzeugWahl): Verweis => ({
  assetId: art === "anlage" ? id : null,
  leasedVehicleId: art === "leasing" ? id : null,
  vehicleId: art === "fahrtenbuch" ? id : null,
});

const gehoertZu = ({ id }: FahrzeugWahl, v: Verweis): boolean => (v.assetId ?? v.leasedVehicleId ?? v.vehicleId) === id;

const monatVon = (datum: string): number => Number(datum.slice(5, 7));

export async function monateDesFahrzeugs(q: Db | Tx, wahl: FahrzeugWahl, jahr: number): Promise<ArbeitswegMonat[]> {
  const { von, bis } = kalenderjahrZeitraum(jahr);
  const rows = await q
    .select()
    .from(arbeitswege)
    .where(between(arbeitswege.monat, von, bis))
    .orderBy(asc(arbeitswege.monat));
  return rows.filter((r) => gehoertZu(wahl, r)).map((r) => ({ monat: monatVon(r.monat), km: r.km, tage: r.tage }));
}

export async function buchungDesFahrzeugs(q: Db | Tx, wahl: FahrzeugWahl, jahr: number): Promise<Jahresbuchung | null> {
  const rows = await q
    .select()
    .from(arbeitswegJahre)
    .where(and(eq(arbeitswegJahre.jahr, jahr), gueltig()));
  return rows.find((r) => gehoertZu(wahl, r)) ?? null;
}

export interface WegeZeile extends WegeFahrzeug {
  /** Eingetragene Monate, auch solche ohne Tage */
  wege: ArbeitswegMonat[];
  buchung: Omit<Jahresbuchung, "assetId" | "leasedVehicleId" | "vehicleId" | "reversesId"> | null;
}

/** Alle betrieblichen Fahrzeuge des Jahres mit ihren Wegen und der Buchung */
export async function wegeUebersicht(jahr: number, q: Db | Tx = db): Promise<WegeZeile[]> {
  return Promise.all(
    (await wegeFahrzeuge(jahr, q)).map(async (f) => ({
      ...f,
      wege: await monateDesFahrzeugs(q, f, jahr),
      buchung: await buchungDesFahrzeugs(q, f, jahr),
    })),
  );
}

/** Namen der Fahrzeuge, deren Wege eingetragen, aber noch nicht gebucht sind; für die Anlage EÜR */
export async function offeneWege(jahr: number, q: Db | Tx = db): Promise<string[]> {
  const { von, bis } = kalenderjahrZeitraum(jahr);
  const eingetragen = await q
    .select({ id: arbeitswege.id })
    .from(arbeitswege)
    .where(and(between(arbeitswege.monat, von, bis), gt(arbeitswege.tage, 0)))
    .limit(1);
  if (eingetragen.length === 0) return [];
  return (await wegeUebersicht(jahr, q)).filter((f) => !f.buchung && f.wege.some((m) => m.tage > 0)).map((f) => f.name);
}
