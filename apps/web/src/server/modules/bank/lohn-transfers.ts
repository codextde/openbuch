import { formatEuro, isEwrIban, isValidIban, LOHN_KONTEN, monatsname, type Cents, type SepaTransaction } from "@haben/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import {
  bezahltText,
  ladeLohnZahlstaende,
  type LohnAuszahlung,
  lohnAuszahlungen,
  lohnsaldoOhneMonat,
  lohnverbindlichkeitSaldo,
  unklarText,
  zahlbetrag,
} from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { BankError } from "./bank-error.ts";
import { type LohnBarzahlung, lohnBarzahlungen, mehrAlsOffen } from "./lohn-barzahlung.ts";
import { auftraggeber, newId, schreibeUeberweisungsdatei } from "./sepa-transfers.ts";

/*
 * SEPA-Datei aus festgeschriebenen Lohnabrechnungen (#2889), auf der pain.001-Datei der Belege. Haben bucht dabei nichts:
 * Bezahlt wird über den Bankabgleich („Lohn/Gehalt an Mitarbeiter“).
 */

export interface LohnZahlung extends LohnAuszahlung {
  /** Was jetzt zu zahlen ist, sonst was eine zweite Überweisung überwiese, sonst die Auszahlung */
  amount: Cents;
  /** Der Betrag steht schon in einer Datei; noch einmal nur, wenn die Bank sie nicht ausgeführt hat */
  wiederholung: boolean;
  /** Was zu klären ist, bevor der Lohn hinausgeht; dann nur mit Bestätigung */
  frage: string | null;
  /** Warum nichts mehr zu zahlen ist, etwa weil ein Auftrag an die Bank läuft; mit `bar` steht es dort */
  erledigt: string | null;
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
  const [saldo, { spaeter, saldoAusgleich }] = await Promise.all([
    lohnverbindlichkeitSaldo(db, LOHN_KONTEN[kontenrahmen].verbLohn, kontenrahmen),
    lohnsaldoOhneMonat(year, month),
  ]);
  const offen = saldo + saldoAusgleich - spaeter;
  return offen < gebucht ? Math.max(offen, 0) : null;
}

/**
 * Lohnabrechnungen eines Monats zum Überweisen. `nurNochOffen` über 0 warnt, etwa wenn ohne Datei ein Teil bezahlt wurde; 0 nennt den Lohn bezahlt.
 * Zahlungen hängen an keiner Abrechnung: Was von älteren Monaten noch offen ist, zählt mit und kann die Warnung verdecken.
 */
export async function lohnZahlungen(year: number, month: number, ohne?: string): Promise<{ abrechnungen: LohnZahlung[]; nurNochOffen: Cents | null }> {
  const [auszahlungen, frueher] = await Promise.all([lohnAuszahlungen(year, month, db, ohne), fruehereUeberweisungen(year, month)]);
  const bar = await lohnBarzahlungen(auszahlungen.map((a) => a.payslipId));
  const abrechnungen = auszahlungen.map((a) => {
    const { stand } = a;
    const { gezahlt } = stand;
    const alles = gezahlt.bar >= stand.soll;
    const schon = stand.soll - gezahlt.abschlag - stand.offen;
    const betrag = zahlbetrag(stand);
    const frage = betrag === null ? null : unklarText(stand);
    const warnungen = [
      ...(frage ? [frage] : []),
      ...(a.ibanGeaendert ? ["IBAN seit der Abrechnung geändert: prüfe, ob sie von der Person stammt"] : []),
      ...(stand.offen > 0 && schon > 0
        ? [
            `${formatEuro(schon)} sind für diesen Monat schon ${gezahlt.bar === schon ? "bar ausgezahlt" : "bezahlt oder in einer Überweisung"}; hier steht der Rest`,
          ]
        : []),
    ];
    return {
      ...a,
      amount: betrag ?? stand.soll - gezahlt.abschlag,
      wiederholung: stand.offen === 0 && betrag !== null,
      frage,
      erledigt: betrag === null && !alles ? bezahltText(stand) : null,
      problem: ibanProblem(a.iban),
      warning: warnungen.join(". ") || null,
      ueberweisungen: frueher(a.employeeId),
      bar: alles ? (bar.get(a.payslipId)?.at(-1) ?? null) : null,
    };
  });
  const gebucht = abrechnungen.filter((a) => a.gebucht && !a.bar && a.erledigt === null).reduce((sum, a) => sum + a.amount, 0);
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
  /** Dass es für einen dieser Löhne schon eine Überweisung gibt, stand beim Auswählen dabei */
  trotzdem: z.boolean().optional(),
});

export type LohnTransferInput = z.infer<typeof lohnTransferSchema>;

/** Eine Lohnabrechnung in einer SEPA-Datei */
export interface GeplanteLohnzahlung {
  payslipId: string;
  transaction: SepaTransaction;
}

/** Die Überweisungen zu den gewählten Abrechnungen oder warum es nicht geht; `ohne`: so, als gäbe es diesen Auftrag nicht (transfer_id) */
export async function lohnzahlungenPlanen(payslipIds: readonly string[], q: Db | Tx = db, ohne?: string): Promise<GeplanteLohnzahlung[]> {
  const rows = await q
    .select({ id: schema.payslips.id, year: schema.payslips.year, month: schema.payslips.month })
    .from(schema.payslips)
    .where(inArray(schema.payslips.id, [...payslipIds]));
  const monate = new Map(rows.map((r) => [`${r.year}-${r.month}`, r]));
  const offen = new Map<string, LohnAuszahlung>();
  for (const { year, month } of monate.values()) for (const a of await lohnAuszahlungen(year, month, q, ohne)) offen.set(a.payslipId, a);

  const problems: string[] = [];
  const planned = payslipIds.flatMap((payslipId) => {
    const a = offen.get(payslipId);
    if (!a) {
      problems.push("Eine gewählte Abrechnung ist nicht mehr auszuzahlen.");
      return [];
    }
    const amount = zahlbetrag(a.stand);
    const problem = amount === null ? bezahltText(a.stand) : ibanProblem(a.iban);
    if (amount === null || problem) {
      problems.push(`${a.name}: ${problem}`);
      return [];
    }
    const remittance = `Lohn ${monatsname(a.year, a.month)}`;
    return [{ payslipId, transaction: { endToEndId: newId(), amount, creditor: { name: a.name, iban: a.iban }, remittance } }];
  });
  const { kontenrahmen } = await loadCompany(q);
  const gebucht = planned.filter((p) => offen.get(p.payslipId)!.gebucht).reduce((s, p) => s + p.transaction.amount, 0);
  const zuViel = gebucht > 0 ? await mehrAlsOffen(q, gebucht, kontenrahmen, await ladeLohnZahlstaende(q, ohne)) : null;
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
  return schreibeUeberweisungsdatei(
    actor,
    auftrag,
    planned.map(({ transaction }, i) => ({ name: transaction.creditor.name, transaction, gesehen: { iban: input.abrechnungen[i]!.iban } })),
    now,
    (tx, transferId) => lohnpositionenSpeichern(tx, transferId, planned),
    vorher && ((tx) => vorher(tx, planned)),
  );
}
