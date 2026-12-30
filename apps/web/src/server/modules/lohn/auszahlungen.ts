import type { Cents } from "@haben/core";
import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { gebuchteAbrechnungen } from "./buchung.ts";
import { nurUnterschied } from "./korrektur-offen.ts";

/** Eine auszuzahlende Abrechnung eines Monats, mit der Bankverbindung aus den Stammdaten */
export interface LohnAuszahlung {
  payslipId: string;
  employeeId: string;
  name: string;
  year: number;
  month: number;
  zahltag: string;
  amount: Cents;
  /** IBAN aus den Stammdaten, leer ohne */
  iban: string;
  /** Die Stammdaten nennen eine andere IBAN als die festgeschriebene Abrechnung */
  ibanGeaendert: boolean;
  /** Ob die Abrechnung im geltenden Kontenrahmen gebucht ist, also in dessen Saldo der Lohnverbindlichkeiten steckt */
  gebucht: boolean;
}

/** Festgeschriebene, nicht stornierte Abrechnungen des Monats mit Auszahlung, nach Personalnummer (#2889) */
export async function lohnAuszahlungen(year: number, month: number, q: Db | Tx = db): Promise<LohnAuszahlung[]> {
  const { kontenrahmen } = await loadCompany(q);
  const rows = await q
    .select({ p: schema.payslips, e: schema.employees })
    .from(schema.payslips)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.payslips.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .where(and(eq(schema.payslips.year, year), eq(schema.payslips.month, month), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(schema.employees.personalnummer));
  const unterschied = await nurUnterschied(
    db,
    rows.map((r) => r.p.id),
  );
  const betrag = (p: { id: string; auszahlung: Cents }) => unterschied.get(p.id) ?? p.auszahlung;
  const auszahlbar = rows.filter((r) => r.p.lockedAt && betrag(r.p) > 0);
  const gebucht = await gebuchteAbrechnungen(
    auszahlbar.map((r) => r.p.id),
    q,
    kontenrahmen,
  );
  return auszahlbar.map(({ p, e }) => ({
    payslipId: p.id,
    employeeId: e.id,
    name: `${e.vorname} ${e.nachname}`,
    year,
    month,
    zahltag: p.zahltag,
    amount: betrag(p),
    iban: e.iban,
    ibanGeaendert: p.mitarbeiter.iban !== "" && p.mitarbeiter.iban !== e.iban,
    gebucht: gebucht.has(p.id),
  }));
}

/**
 * Summe der gebuchten, nicht stornierten Auszahlungen nach dem Monat: Der Saldo der Lohnverbindlichkeiten gilt über alle
 * Monate, bezahlt wird in der Regel der älteste zuerst.
 */
export async function spaetereLohnAuszahlungen(year: number, month: number): Promise<Cents> {
  const { kontenrahmen } = await loadCompany();
  const rows = await db
    .select({ id: schema.payslips.id, auszahlung: schema.payslips.auszahlung })
    .from(schema.payslips)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .where(
      and(
        or(gt(schema.payslips.year, year), and(eq(schema.payslips.year, year), gt(schema.payslips.month, month))),
        isNotNull(schema.payslips.lockedAt),
        isNull(schema.payslipCancellations.id),
      ),
    );
  const gebucht = await gebuchteAbrechnungen(
    rows.map((r) => r.id),
    db,
    kontenrahmen,
  );
  const unterschied = await nurUnterschied(db, [...gebucht]);
  return rows.filter((r) => gebucht.has(r.id)).reduce((sum, r) => sum + (unterschied.get(r.id) ?? r.auszahlung), 0);
}
