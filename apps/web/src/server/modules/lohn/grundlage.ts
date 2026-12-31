import { isDeepStrictEqual } from "node:util";
import { type Cents, type Fehlzeit, JAHRESAUSGLEICH, kalenderjahrZeitraum, monatsgrenzen } from "@haben/core";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { lohnGrundlagen } from "../../db/openbuch/lohn-steuer.ts";
import { svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import { alsFehlzeit } from "./fehlzeiten.ts";
import type { Payslip } from "./payroll.ts";

/*
 * Womit eine festgeschriebene Abrechnung gerechnet ist und was sie nicht selbst festhält: Zeiten ohne Lohn und ein Entgelt nur
 * für ihren Monat. Ohne sie ließe sich ein gekürztes Gehalt nach einer geänderten Abwesenheit nicht von einem eingetragenen
 * unterscheiden. Wer vor dieser Tabelle festgeschrieben ist, hat keine; dann stehen die Zeiten von damals im Protokoll.
 */

export interface Grundlage {
  fehlzeiten: readonly Fehlzeit[];
  /** Entgelt nur für den Monat, null für das reguläre; undefined, wenn es damals niemand festhielt */
  entgelt?: Cents | null;
}

/** Zeiten ohne Lohn, auf den Zeitraum begrenzt und geordnet */
export const imZeitraum = (zeiten: readonly Fehlzeit[], von: string, bis: string): Fehlzeit[] =>
  zeiten
    .filter((z) => z.von <= bis && (z.bis === null || z.bis >= von))
    .map((z) => ({ art: z.art, von: z.von < von ? von : z.von, bis: z.bis === null || z.bis > bis ? bis : z.bis }))
    .toSorted((a, b) => a.von.localeCompare(b.von) || a.art.localeCompare(b.art));

export async function speichereGrundlage(tx: Tx, p: Pick<Payslip, "id" | "year" | "month">, g: Grundlage): Promise<void> {
  const fehlzeiten = imZeitraum(g.fehlzeiten, kalenderjahrZeitraum(p.year).von, monatsgrenzen(p.year, p.month).letzter);
  await tx.insert(lohnGrundlagen).values({ id: p.id, fehlzeiten, entgelt: g.entgelt });
}

type Festgeschrieben = Pick<Payslip, "id" | "employeeId" | "lockedAt">;

/** Zeiten ohne Lohn, wie sie beim Festschreiben eingetragen waren: der Stand von heute ohne die Änderungen danach */
async function fehlzeitenDamals(q: Db | Tx, payslips: readonly Festgeschrieben[]): Promise<Map<string, Fehlzeit[]>> {
  if (payslips.length === 0) return new Map();
  const personen = [...new Set(payslips.map((p) => p.employeeId))];
  const seit = new Date(Math.min(...payslips.map((p) => Number(p.lockedAt))));
  const { auditLog } = schema;
  const heutige = await q.select().from(svAnlaesse).where(inArray(svAnlaesse.employeeId, personen));
  const danach = await q
    .select({
      at: auditLog.at,
      rowId: auditLog.rowId,
      action: auditLog.action,
      alt: auditLog.oldValue,
      person: sql<string>`coalesce(old_value, new_value) ->> 'employee_id'`,
    })
    .from(auditLog)
    .where(and(eq(auditLog.tableName, "openbuch_sv_anlaesse"), gt(auditLog.at, seit), inArray(sql`coalesce(old_value, new_value) ->> 'employee_id'`, personen)))
    .orderBy(asc(auditLog.id));
  return new Map(
    payslips.map((p) => {
      const spaeter = danach.filter((a) => a.person === p.employeeId && a.at > p.lockedAt!);
      const ersteJeZeile = spaeter.filter((a, i) => spaeter.findIndex((x) => x.rowId === a.rowId) === i);
      const unveraendert = heutige.filter((z) => z.employeeId === p.employeeId && !spaeter.some((a) => a.rowId === z.id));
      const vorher = ersteJeZeile.flatMap((a) => (a.action === "INSERT" ? [] : [a.alt as Parameters<typeof alsFehlzeit>[0]]));
      return [p.id, [...unveraendert, ...vorher].flatMap(alsFehlzeit)];
    }),
  );
}

/** Je festgeschriebener Abrechnung ihre Grundlage */
export async function ladeGrundlagen(q: Db | Tx, payslips: readonly Festgeschrieben[]): Promise<Map<string, Grundlage>> {
  const feste = payslips.filter((p) => p.lockedAt);
  if (feste.length === 0) return new Map();
  const zeilen = await q
    .select()
    .from(lohnGrundlagen)
    .where(
      inArray(
        lohnGrundlagen.id,
        feste.map((p) => p.id),
      ),
    );
  const gespeichert = new Map<string, Grundlage>(zeilen.map((z) => [z.id, z]));
  const damals = await fehlzeitenDamals(
    q,
    feste.filter((p) => !gespeichert.has(p.id)),
  );
  return new Map(feste.map((p) => [p.id, gespeichert.get(p.id) ?? { fehlzeiten: damals.get(p.id)! }]));
}

export const mitAusgleich = (p: Pick<Payslip, "bestandteile">): boolean => p.bestandteile.some((b) => b.lohnart === JAHRESAUSGLEICH);

/** Die Zeiten ohne Lohn sind nicht mehr die, mit denen gerechnet ist; der Jahresausgleich im Dezember hängt an denen des ganzen Jahres */
export function andereFehlzeiten(p: Pick<Payslip, "year" | "month" | "bestandteile">, g: Grundlage, heute: readonly Fehlzeit[]): boolean {
  const { erster, letzter } = monatsgrenzen(p.year, p.month);
  const von = mitAusgleich(p) ? kalenderjahrZeitraum(p.year).von : erster;
  return !isDeepStrictEqual(imZeitraum(g.fehlzeiten, von, letzter), imZeitraum(heute, von, letzter));
}
