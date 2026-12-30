import { compactIban, formatEuro, isEwrIban, isValidIban, LOHN_KONTEN, monatsname, type Cents, type SepaTransaction } from "@haben/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { lohnAuszahlungen, lohnverbindlichkeitSaldo, spaetereLohnAuszahlungen, type LohnAuszahlung } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { BankError } from "./bank-error.ts";
import { barSumme, type LohnBarzahlung, lohnBarzahlungen, mehrAlsOffen } from "./lohn-barzahlung.ts";
import { auftraggeber, newId, schreibeUeberweisungsdatei } from "./sepa-transfers.ts";

/*
 * SEPA-Datei aus festgeschriebenen Lohnabrechnungen (#2889), auf der pain.001-Datei der Belege. Haben bucht dabei nichts:
 * Bezahlt wird über den Bankabgleich („Lohn/Gehalt an Mitarbeiter“).
 */

export interface LohnZahlung extends LohnAuszahlung {
  /** Auszahlung ohne das, was für den Monat schon bar gezahlt ist */
  amount: Cents;
  /** Warum die Abrechnung nicht in die Datei kann: IBAN fehlt oder ist ungültig */
  problem: string | null;
  warning: string | null;
  /** Früher erzeugte Dateien für diese Person und diesen Monat, auch zu einer seither stornierten Abrechnung */
  ueberweisungen: { transferId: string; createdAt: Date; executionDate: string; amount: Cents }[];
  /** Letzte Zahlung aus der Kasse, wenn damit alles ausgezahlt ist; sonst null */
  bar: LohnBarzahlung | null;
}

/** Warum sich an die IBAN nichts überweisen lässt; `wo` sagt, wo sie steht */
export function ibanProblem(iban: string, wo = "beim Mitarbeiter"): string | null {
  if (iban === "") return `IBAN fehlt: ${wo} eintragen`;
  if (!isValidIban(iban)) return `IBAN ${iban} ist ungültig: ${wo} berichtigen`;
  return isEwrIban(iban) ? null : `IBAN ${iban} liegt außerhalb des EWR: bitte direkt im Online-Banking überweisen`;
}

/** Überweisungen des Monats je Mitarbeiter, neueste zuerst */
async function fruehereUeberweisungen(year: number, month: number) {
  const rows = await db
    .select({
      employeeId: schema.payslips.employeeId,
      amount: schema.sepaPayslipItems.amount,
      transferId: schema.sepaTransfers.id,
      createdAt: schema.sepaTransfers.createdAt,
      executionDate: schema.sepaTransfers.executionDate,
    })
    .from(schema.sepaPayslipItems)
    .innerJoin(schema.sepaTransfers, eq(schema.sepaTransfers.id, schema.sepaPayslipItems.transferId))
    .innerJoin(schema.payslips, eq(schema.payslips.id, schema.sepaPayslipItems.payslipId))
    .where(and(eq(schema.payslips.year, year), eq(schema.payslips.month, month)))
    .orderBy(desc(schema.sepaTransfers.createdAt));
  return (employeeId: string) => rows.filter((r) => r.employeeId === employeeId).map(({ employeeId: _, ...ueberweisung }) => ueberweisung);
}

/** Was laut Buchhaltung für den Monat noch offen ist, wenn es unter den gebuchten Abrechnungen `gebucht` liegt; sonst null */
async function nurNochOffen(year: number, month: number, gebucht: Cents): Promise<Cents | null> {
  if (gebucht === 0) return null;
  const { kontenrahmen } = await loadCompany();
  const [saldo, spaetere] = await Promise.all([
    lohnverbindlichkeitSaldo(db, LOHN_KONTEN[kontenrahmen].verbLohn, kontenrahmen),
    spaetereLohnAuszahlungen(year, month),
  ]);
  const offen = saldo - spaetere;
  return offen < gebucht ? Math.max(offen, 0) : null;
}

/**
 * Lohnabrechnungen eines Monats zum Überweisen. `nurNochOffen` warnt, etwa wenn ohne Datei schon bezahlt wurde. Zahlungen
 * hängen an keiner Abrechnung: Was von älteren Monaten noch offen ist, zählt mit und kann die Warnung verdecken.
 */
export async function lohnZahlungen(year: number, month: number): Promise<{ abrechnungen: LohnZahlung[]; nurNochOffen: Cents | null }> {
  const [auszahlungen, frueher] = await Promise.all([lohnAuszahlungen(year, month), fruehereUeberweisungen(year, month)]);
  const bar = await lohnBarzahlungen(auszahlungen.map((a) => a.payslipId));
  const abrechnungen = auszahlungen.map((a) => {
    const barGezahlt = barSumme(bar.get(a.payslipId));
    const alles = barGezahlt >= a.amount;
    const warnungen = [
      ...(a.ibanGeaendert ? ["IBAN seit der Abrechnung geändert: prüfe, ob sie von der Person stammt"] : []),
      ...(barGezahlt > 0 && !alles ? [`${formatEuro(barGezahlt)} sind für diesen Monat schon bar ausgezahlt; hier steht der Rest`] : []),
    ];
    return {
      ...a,
      amount: alles ? a.amount : a.amount - barGezahlt,
      problem: ibanProblem(a.iban),
      warning: warnungen.join(". ") || null,
      ueberweisungen: frueher(a.employeeId),
      bar: alles ? (bar.get(a.payslipId)?.at(-1) ?? null) : null,
    };
  });
  const gebucht = abrechnungen.filter((a) => a.gebucht && !a.bar).reduce((sum, a) => sum + a.amount, 0);
  return { abrechnungen, nurNochOffen: await nurNochOffen(year, month, gebucht) };
}

export const lohnTransferSchema = z.object({
  bankAccountId: z.uuid(),
  executionDate: z.iso.date(),
  abrechnungen: z
    .array(
      z.object({
        payslipId: z.uuid(),
        /** Die angezeigte IBAN: Hat sie sich seither geändert, entsteht keine Datei */
        iban: z.string(),
      }),
    )
    .min(1, "Keine Abrechnung ausgewählt")
    .max(500)
    .refine((liste) => new Set(liste.map((a) => a.payslipId)).size === liste.length, "Eine Abrechnung ist doppelt ausgewählt"),
});

export type LohnTransferInput = z.infer<typeof lohnTransferSchema>;

/** Eine Lohnabrechnung in einer SEPA-Datei */
export interface GeplanteLohnzahlung {
  payslipId: string;
  transaction: SepaTransaction;
}

/** Die Überweisungen zu den gewählten Abrechnungen oder warum es nicht geht */
export async function lohnzahlungenPlanen(payslipIds: readonly string[], q: Db | Tx = db): Promise<GeplanteLohnzahlung[]> {
  const rows = await q
    .select({ id: schema.payslips.id, year: schema.payslips.year, month: schema.payslips.month })
    .from(schema.payslips)
    .where(inArray(schema.payslips.id, [...payslipIds]));
  const monate = new Map(rows.map((r) => [`${r.year}-${r.month}`, r]));
  const offen = new Map<string, LohnAuszahlung>();
  for (const { year, month } of monate.values()) for (const a of await lohnAuszahlungen(year, month, q)) offen.set(a.payslipId, a);

  const bar = await lohnBarzahlungen([...payslipIds], q);
  const problems: string[] = [];
  const planned = payslipIds.flatMap((payslipId) => {
    const a = offen.get(payslipId);
    if (!a) {
      problems.push("Eine gewählte Abrechnung ist nicht mehr auszuzahlen.");
      return [];
    }
    const amount = a.amount - barSumme(bar.get(payslipId));
    const problem = amount <= 0 ? "schon bar ausgezahlt" : ibanProblem(a.iban);
    if (problem) {
      problems.push(`${a.name}: ${problem}`);
      return [];
    }
    const remittance = `Lohn ${monatsname(a.year, a.month)}`;
    return [{ payslipId, transaction: { endToEndId: newId(), amount, creditor: { name: a.name, iban: a.iban }, remittance } }];
  });
  const { kontenrahmen } = await loadCompany(q);
  const gebucht = planned.filter((p) => offen.get(p.payslipId)!.gebucht).reduce((s, p) => s + p.transaction.amount, 0);
  const zuViel = gebucht > 0 ? await mehrAlsOffen(q, gebucht, kontenrahmen) : null;
  if (zuViel) problems.push(zuViel);
  if (problems.length > 0) throw new BankError(problems.join(" "));
  return planned;
}

/** Hält je Abrechnung ihre Überweisung fest */
export async function lohnpositionenSpeichern(tx: Tx, transferId: string, planned: readonly GeplanteLohnzahlung[]): Promise<void> {
  await tx.insert(schema.sepaPayslipItems).values(
    planned.map(({ payslipId, transaction }) => ({
      transferId,
      payslipId,
      endToEndId: transaction.endToEndId,
      amount: transaction.amount,
      creditorName: transaction.creditor.name,
      creditorIban: transaction.creditor.iban,
      remittance: transaction.remittance,
    })),
  );
}

/** Erzeugt die pain.001-Datei für die gewählten Abrechnungen und hält sie fest (sepa_transfers, sepa_payslip_items) */
export async function createLohnTransfer(
  actor: string,
  input: LohnTransferInput,
  now = new Date(),
  /** Prüft in der schreibenden Transaktion, ob die Überweisungen noch hinaus dürfen */
  vorher?: (tx: Tx, planned: readonly GeplanteLohnzahlung[]) => Promise<void>,
): Promise<{ id: string; filename: string }> {
  const auftrag = await auftraggeber(input.bankAccountId, input.executionDate, now);
  const planned = await lohnzahlungenPlanen(input.abrechnungen.map((a) => a.payslipId));
  const gesehen = new Map(input.abrechnungen.map((a) => [a.payslipId, compactIban(a.iban)]));
  const geaendert = planned.filter((p) => gesehen.get(p.payslipId) !== compactIban(p.transaction.creditor.iban));
  if (geaendert.length > 0)
    throw new BankError(
      geaendert
        .map((p) => `${p.transaction.creditor.name}: Die IBAN hat sich geändert, seit du die Liste geöffnet hast. Lade die Seite neu und prüfe sie.`)
        .join(" "),
    );
  return schreibeUeberweisungsdatei(
    actor,
    auftrag,
    planned.map((p) => p.transaction),
    now,
    (tx, transferId) => lohnpositionenSpeichern(tx, transferId, planned),
    vorher && ((tx) => vorher(tx, planned)),
  );
}
