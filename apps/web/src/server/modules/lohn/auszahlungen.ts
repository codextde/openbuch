import type { Cents, LohnZahlstand } from "@haben/core";
import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { gebuchteAbrechnungen } from "./buchung.ts";
import { ladeLohnZahlstaende, ueberzahlteLoehne } from "./zahlstand.ts";

/** Eine auszuzahlende Abrechnung eines Monats, mit der Bankverbindung aus den Stammdaten */
export interface LohnAuszahlung {
  payslipId: string;
  employeeId: string;
  name: string;
  year: number;
  month: number;
  zahltag: string;
  /** Jetzt zu zahlen; 0, wenn alles bezahlt oder in einer Überweisung steht */
  amount: Cents;
  /** Was zu zahlen war und auf welchem Weg schon gezahlt ist, auch zu stornierten Abrechnungen des Monats */
  stand: LohnZahlstand;
  /** IBAN aus den Stammdaten, leer ohne */
  iban: string;
  /** Die Stammdaten nennen eine andere IBAN als die festgeschriebene Abrechnung */
  ibanGeaendert: boolean;
  /** Ob die Abrechnung im geltenden Kontenrahmen gebucht ist, also in dessen Saldo der Lohnverbindlichkeiten steckt */
  gebucht: boolean;
}

/**
 * Festgeschriebene, nicht stornierte Abrechnungen des Monats mit Auszahlung, nach Personalnummer (#2889). `ohne`: so, als gäbe es
 * diese Überweisungsdatei oder diesen Auftrag nicht.
 */
export async function lohnAuszahlungen(year: number, month: number, q: Db | Tx = db, ohne?: string): Promise<LohnAuszahlung[]> {
  const { kontenrahmen } = await loadCompany(q);
  const rows = await q
    .select({ p: schema.payslips, e: schema.employees })
    .from(schema.payslips)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.payslips.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .where(and(eq(schema.payslips.year, year), eq(schema.payslips.month, month), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(schema.employees.personalnummer));
  const staende = await ladeLohnZahlstaende(q, ohne);
  const auszahlbar = rows.filter((r) => (staende.get(r.p.id)?.soll ?? 0) > 0);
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
    amount: staende.get(p.id)!.offen,
    stand: staende.get(p.id)!,
    iban: e.iban,
    ibanGeaendert: p.mitarbeiter.iban !== "" && p.mitarbeiter.iban !== e.iban,
    gebucht: gebucht.has(p.id),
  }));
}

/**
 * Was der Saldo der Lohnverbindlichkeiten außer dem Monat noch enthält: `spaeter` die Löhne danach, soweit die Buchhaltung keine
 * Zahlung kennt (bezahlt wird in der Regel der älteste zuerst), `ueberzahlt` was Personen zu viel bekommen haben und den Saldo drückt.
 */
export async function lohnsaldoOhneMonat(year: number, month: number, q: Db | Tx = db): Promise<{ spaeter: Cents; ueberzahlt: Cents }> {
  const { kontenrahmen } = await loadCompany(q);
  const p = schema.payslips;
  const rows = await q
    .select({ id: p.id })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(or(gt(p.year, year), and(eq(p.year, year), gt(p.month, month))), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  const gebucht = await gebuchteAbrechnungen(
    rows.map((r) => r.id),
    q,
    kontenrahmen,
  );
  const staende = await ladeLohnZahlstaende(q);
  return {
    spaeter: [...gebucht].reduce((summe, id) => summe + Math.max(staende.get(id)!.soll - staende.get(id)!.verbucht, 0), 0),
    ueberzahlt: await ueberzahlteLoehne(q, staende),
  };
}
