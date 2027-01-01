import { type EbTransaction, enableBankingStatement } from "@haben/import";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { listDateiImporte, nimmImportZurueck } from "./import-zuruecknehmen.ts";
import { abrufNachVertrag } from "./vertrag-abruf.ts";

/** Was ein zurückgenommener Import enthielt, bringt der Abruf danach neu. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Abruf nach einem zurückgenommenen Import (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const TAG = "2026-10-02";
  const csv = () => {
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const zeile = ["02.10.26", "02.10.26", "Gebucht", "Testfirma", "Papierhandel", "Toner", "Ausgang", "", "-45,90", "", "", ""];
    return { bytes: new TextEncoder().encode(`\uFEFF${kopf}${zeile.map((c) => `"${c}"`).join(";")}\n`), filename: "auszug.csv" };
  };
  const toner = (entry_reference: string): EbTransaction => ({
    entry_reference,
    transaction_amount: { currency: "EUR", amount: "45.90" },
    credit_debit_indicator: "DBIT",
    status: "BOOK",
    booking_date: TAG,
    creditor: { name: "Papierhandel" },
    remittance_information: ["Toner"],
  });

  it.each([
    ["laufender Nummer", (nr: number) => `${TAG}-${nr}`],
    ["fester Referenz", () => "REF-4711"],
  ])("mit %s", async (_, referenz) => {
    const { storeBatch } = await import("./import-batch.ts");
    const { db } = await import("../../db/index.ts");
    const { accountId } = await u.bank.importStatement(actor, csv(), null);
    const abruf = (nr: number) => {
      const fenster = { transactions: [toner(referenz(nr))], balances: [], dateFrom: "2026-09-25", dateTo: "2026-10-05" };
      const { input } = abrufNachVertrag({
        identificationHash: "hash-ruecknahme",
        ...fenster,
        now: new Date("2026-10-05T12:00:00Z"),
        fetchId: `abruf-${nr}`,
        statement: enableBankingStatement({ account: { uid: "u" }, ...fenster }),
        source: { filename: `Abruf ${nr}`, sha256: `abruf-${nr}` },
      });
      return db.transaction((tx) => storeBatch(tx, input, accountId));
    };
    const [datei] = await listDateiImporte(accountId);
    await nimmImportZurueck(actor, { importId: datei!.id, grund: "falsche Datei" });
    expect((await abruf(0)).added).toBe(1);
    expect((await abruf(1)).added).toBe(0);
    const offen = await u.sql`select amount::int as amount from bank_transactions where bank_account_id = ${accountId} and not haben_bank_neutralized(id)`;
    expect(offen.map((z) => z.amount)).toEqual([-4_590]);
  });

  it("gibt den Umsatz aus der neu importierten Datei keiner anderen Zahlung, obwohl der zurückgenommene ihn schon enthielt", async () => {
    const { storeBatch } = await import("./import-batch.ts");
    const { db } = await import("../../db/index.ts");
    const [konto] = await u.sql<{ id: string }[]>`insert into bank_accounts (name, iban) values ('Girokonto', 'DE12120300001234567890') returning id`;
    const accountId = konto!.id;
    const abruf = (nr: number, transactions: EbTransaction[]) => {
      const fenster = { transactions, balances: [], dateFrom: "2026-09-25", dateTo: "2026-10-05" };
      const { input } = abrufNachVertrag({
        identificationHash: "hash-ruecknahme-text",
        ...fenster,
        now: new Date("2026-10-05T12:00:00Z"),
        fetchId: `text-${nr}`,
        statement: enableBankingStatement({ account: { uid: "u" }, ...fenster }),
        source: { filename: `Abruf ${nr}`, sha256: `text-${nr}` },
      });
      return db.transaction((tx) => storeBatch(tx, input, accountId));
    };
    await abruf(0, []);
    await u.bank.importStatement(actor, csv(), accountId, "trotzdem");
    const [datei] = await listDateiImporte(accountId);
    await nimmImportZurueck(actor, { importId: datei!.id, grund: "falsche Datei" });
    await u.bank.importStatement(actor, csv(), accountId, "trotzdem");
    const mitReferenz: EbTransaction = { ...toner("REF-4711"), remittance_information: ["Papier"] };
    await abruf(1, [mitReferenz, toner(`${TAG}-0`)]);
    const offen = await u.sql`select purpose from bank_transactions where bank_account_id = ${accountId} and not haben_bank_neutralized(id) order by purpose`;
    expect(offen.map((z) => z.purpose)).toEqual(["Papier", "Toner"]);
  });
});
