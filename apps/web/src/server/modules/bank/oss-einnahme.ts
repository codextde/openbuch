import {
  AMAZON_FREMDWAEHRUNGEN,
  type BareinnahmeAngabe,
  istOss,
  type KategorieAngabe,
  type OssBehandlung,
  ossDirektFehler,
  ossGiltAm,
  ossLeistungstagFehler,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { ossBareinnahmen, ossEinnahmen } from "../../db/openbuch/oss.ts";
import { UserError } from "../../errors.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";

/** Direkt gebuchte Zahlung mit der Steuer des Ziellands: nur, wenn sie am Tag der Leistung gilt */
export async function pruefeOssEinnahme(
  tx: Tx,
  angabe: Pick<KategorieAngabe, "steuersatz" | "oss"> & { kategorie: OssBehandlung },
  zahlungstag: string,
): Promise<void> {
  const tag = angabe.oss!.leistungstag;
  const fehler = ossDirektFehler(angabe, false, ossGiltAm(await ladeOssWechsel(tx), tag)) ?? ossLeistungstagFehler(tag, zahlungstag);
  if (fehler) throw new UserError(fehler);
}

/**
 * Abrechnungen in Fremdwährung stehen zum Monatskurs des BMF im Konto. Der One-Stop-Shop rechnet mit dem Kurs der EZB vom
 * letzten Tag des Quartals (§ 16 Abs. 6 Satz 4 und 5 UStG, https://www.gesetze-im-internet.de/ustg_1980/__16.html), den
 * OpenBuch nicht abruft.
 */
async function pruefeEuro(tx: Tx, allocationId: string): Promise<void> {
  const { allocations, bankTransactions, bankAccounts } = schema;
  const [konto] = await tx
    .select({ marktplatz: bankAccounts.marketplace })
    .from(allocations)
    .innerJoin(bankTransactions, eq(bankTransactions.id, allocations.transactionId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, bankTransactions.bankAccountId))
    .where(eq(allocations.id, allocationId));
  const waehrung = AMAZON_FREMDWAEHRUNGEN[konto?.marktplatz ?? ""];
  if (waehrung)
    throw new UserError(
      `${konto!.marktplatz} rechnet in ${waehrung} ab, hier steht der Umsatz zum Monatskurs des BMF. Im One-Stop-Shop gilt der Kurs der EZB vom letzten Tag des Quartals (§ 16 Abs. 6 Satz 4 UStG). Schreib für den Verkauf eine Rechnung in Euro zu diesem Kurs und ordne ihr den Umsatz zu.`,
    );
}

/** Land und Tag der Leistung zur Zuordnung; Behandlung und Satz stehen an ihr selbst */
export async function merkeOssEinnahme(tx: Tx, allocationId: string, { kategorie, oss }: { kategorie: string; oss?: KategorieAngabe["oss"] }): Promise<void> {
  if (!istOss(kategorie) || !oss) return;
  await pruefeEuro(tx, allocationId);
  await tx.insert(ossEinnahmen).values({ allocationId, ...oss });
}

/** Dasselbe zur Zeile im Kassenbuch */
export async function merkeOssBareinnahme(tx: Tx, cashEntryId: string, { behandlung, oss }: BareinnahmeAngabe): Promise<void> {
  if (istOss(behandlung) && oss) await tx.insert(ossBareinnahmen).values({ cashEntryId, ...oss });
}
