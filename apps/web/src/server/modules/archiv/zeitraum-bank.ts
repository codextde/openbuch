import type { Zeitraum } from "@haben/core";
import { datevKontoumsaetze } from "@haben/import";
import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { bankAccountIncludedSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { csv, money } from "./csv.ts";
import { safeName, uniquePath } from "./export-paths.ts";
import type { ArchiveFile } from "./export-zip.ts";
import { groupBy } from "./group-by.ts";

/*
 * Bankumsätze eines Zeitraums für die Kanzlei oder eine andere Software (SB-111 bis SB-114): je Konto mit Umsätzen eine lesbare CSV, mit
 * deutscher oder österreichischer IBAN dazu die Datei für das elektronische Bankbuchen in DATEV. Private Konten sind nie dabei.
 */

const KOPF = ["Buchungsdatum", "Wertstellung", "Betrag", "Währung", "Name", "IBAN", "Verwendungszweck", "Umsatzart", "Referenz", "Nicht zugeordnet"];

const OFFEN = bankOpenAmountSql.mapWith(Number);

export async function bankZeitraumDateien({ von, bis }: Zeitraum, nurOffene: boolean): Promise<ArchiveFile[]> {
  const { bankAccounts: k, bankTransactions: u } = schema;
  const umsaetze = await db
    .select({ konto: k, umsatz: u, offen: OFFEN })
    .from(u)
    .innerJoin(k, eq(k.id, u.bankAccountId))
    .where(
      and(
        gte(u.bookingDate, von),
        lte(u.bookingDate, bis),
        ne(k.purpose, "privat"),
        bankAccountIncludedSql("bank_transactions.bank_account_id"),
        nurOffene ? sql`${bankOpenAmountSql} <> 0` : undefined,
      ),
    )
    .orderBy(asc(k.name), asc(k.id), asc(u.bookingDate), asc(u.createdAt), asc(u.id));
  const vergeben = new Set<string>();
  return [...groupBy(umsaetze, (z) => z.konto.id).values()].flatMap((zeilen): ArchiveFile[] => {
    const { konto } = zeilen[0]!;
    const stamm = safeName([konto.name, konto.iban].filter(Boolean).join(" "), 80, "Konto");
    const path = uniquePath(vergeben, `${stamm}.csv`);
    const lesbar: ArchiveFile = {
      path,
      content: csv(
        KOPF,
        zeilen.map(({ umsatz: z, offen }) => [
          z.bookingDate,
          z.valueDate,
          money(z.amount),
          z.currency,
          z.counterpartyName,
          z.counterpartyIban,
          z.purpose,
          z.type,
          z.bankReference,
          money(offen),
        ]),
      ),
      compress: true,
    };
    const datev =
      konto.iban &&
      datevKontoumsaetze(
        konto.iban,
        zeilen.map(({ umsatz: z }) => ({
          buchungsdatum: z.bookingDate,
          valuta: z.valueDate,
          betrag: z.amount,
          waehrung: z.currency,
          partner: z.counterpartyName,
          partnerIban: z.counterpartyIban,
          zweck: z.purpose,
          buchungstext: z.type,
        })),
      );
    return datev ? [lesbar, { path: `DATEV/${path}`, content: datev, compress: true }] : [lesbar];
  });
}
