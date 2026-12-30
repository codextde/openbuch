import { randomBytes } from "node:crypto";
import { pain001, type SepaAddress, type SepaTransaction } from "@haben/core";
import { eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { zahlungskonten } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { BankError } from "./bank-error.ts";

/** Kennung der Datei und der Überweisungen: HABEN- und 16 Hex-Ziffern, im Zeichensatz des Schemas und eindeutig */
export const newId = () => `HABEN-${randomBytes(8).toString("hex").toUpperCase()}`;

const berlinTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Anschrift des Auftraggebers für Zahlungen in SEPA-Länder außerhalb des EWR; ohne Ort keine */
export function firmenanschrift(company: { strasse: string; plz: string; ort: string }): SepaAddress | undefined {
  return company.ort.trim() ? { strasse: company.strasse, plz: company.plz, ort: company.ort, land: "DE" } : undefined;
}

/** Konto, von dem eine SEPA-Datei abgeht, und der Name des Auftraggebers; prüft zugleich das Ausführungsdatum */
export async function auftraggeber(bankAccountId: string, executionDate: string, now: Date) {
  if (executionDate < today(now)) throw new BankError("Das Ausführungsdatum liegt in der Vergangenheit.");
  const [account] = await db.select().from(schema.bankAccounts).where(eq(schema.bankAccounts.id, bankAccountId));
  if (!account?.iban || account.purpose === "zahlungsdienstleister" || account.purpose === "kreditkarte")
    throw new BankError("Bitte ein Bankkonto mit IBAN als Auftraggeberkonto wählen.");
  if (account.excludedAt) throw new BankError(`${account.name} ist ausgeschlossen und kann nicht Auftraggeberkonto sein.`);
  if (account.closedOn) throw new BankError(`${account.name} ist stillgelegt und kann nicht Auftraggeberkonto sein.`);
  const company = await loadCompany();
  const name = (company.kontoinhaber || company.name).trim();
  if (name === "") throw new BankError("Der Firmenname fehlt in den Einstellungen; er steht als Auftraggeber in der Datei.");
  // BIC nur, wenn sie in den Firmendaten zu genau diesem Konto steht; sonst NOTPROVIDED
  const bic = company.iban.replace(/\s+/g, "").toUpperCase() === account.iban ? company.bic : undefined;
  const [einstellung] = await db.select().from(zahlungskonten).where(eq(zahlungskonten.id, account.id));
  return {
    bankAccountId: account.id,
    executionDate,
    debtor: { name, iban: account.iban, bic, address: firmenanschrift(company) },
    sammelbuchung: einstellung?.sammelbuchung ?? false,
  };
}

/** Was an einem Auftrag über FinTS anders ist als an einer Datei zum Hochladen (modules/zahlungen/auftrag-anlegen.ts) */
export interface Auftragsform {
  /** null: ohne Angabe zur Sammelbuchung, bei einer einzelnen Überweisung */
  batchBooking: boolean | null;
  instant: boolean;
}

type Auftraggeber = Awaited<ReturnType<typeof auftraggeber>>;

/** Die pain.001-Datei, noch nicht festgehalten */
export function ueberweisungsdatei(
  auftrag: Auftraggeber,
  transactions: SepaTransaction[],
  now: Date,
  form: Auftragsform = { batchBooking: auftrag.sammelbuchung, instant: false },
) {
  const messageId = newId();
  const result = pain001({
    messageId,
    paymentInfoId: `${messageId}-1`,
    createdAt: berlinTime.format(now).replace(" ", "T"),
    executionDate: auftrag.executionDate,
    debtor: auftrag.debtor,
    transactions,
    ...form,
  });
  if (!result.ok) throw new BankError(result.problems.join("; "));
  const { numberOfTransactions, controlSum, xml } = result;
  return { bankAccountId: auftrag.bankAccountId, messageId, executionDate: auftrag.executionDate, numberOfTransactions, controlSum, xml };
}

/** Hält die Datei in `sepa_transfers` fest und gibt ihre Kennung zurück */
export async function ueberweisungsdateiFesthalten(tx: Tx, datei: ReturnType<typeof ueberweisungsdatei>): Promise<string> {
  const [transfer] = await tx.insert(schema.sepaTransfers).values(datei).returning({ id: schema.sepaTransfers.id });
  return transfer!.id;
}

/**
 * Erzeugt die pain.001-Datei und hält sie fest; `positionen` schreibt in derselben Transaktion, wofür die Überweisungen sind.
 * Gebucht wird nichts.
 */
export async function schreibeUeberweisungsdatei(
  actor: string,
  auftrag: Auftraggeber,
  transactions: SepaTransaction[],
  now: Date,
  positionen: (tx: Tx, transferId: string) => Promise<unknown>,
  vorher?: (tx: Tx) => Promise<void>,
): Promise<{ id: string; filename: string }> {
  const datei = ueberweisungsdatei(auftrag, transactions, now);
  const id = await withActor(actor, async (tx) => {
    await vorher?.(tx);
    const transferId = await ueberweisungsdateiFesthalten(tx, datei);
    await positionen(tx, transferId);
    return transferId;
  });
  return { id, filename: `${datei.messageId}.xml` };
}
