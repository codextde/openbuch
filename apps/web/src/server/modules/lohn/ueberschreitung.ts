import type { Ueberschreitung } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";

/**
 * Grund einer Überschreitung der Geringfügigkeitsgrenze mit der Zahl der Monate, in denen das in den elf Monaten davor
 * schon vorkam (Zeitjahr, § 8 Abs. 1b SGB IV)
 */
export async function ueberschreitung(
  q: Db | Tx,
  employeeId: string,
  year: number,
  month: number,
  grund: string | undefined,
): Promise<Ueberschreitung | undefined> {
  if (!grund) return undefined;
  const p = schema.payslips;
  const monat = sql<number>`${p.year} * 12 + ${p.month}`;
  const jetzt = year * 12 + month;
  const [zahl] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(
      and(
        eq(p.employeeId, employeeId),
        isNull(schema.payslipCancellations.id),
        sql`${monat} between ${jetzt - 11} and ${jetzt - 1}`,
        sql`${p.sv} ? 'ueberschreitung'`,
      ),
    );
  return { grund, bisher: zahl?.n ?? 0 };
}
