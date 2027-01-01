import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/** Letzter bekannter Kontostand (#4343) mit dem gemerkten Beginn eines Abrufs und mit zurückgenommenen Importen. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Letzter bekannter Kontostand: Beginn des Abrufs und Rücknahme (Postgres)", () => {
  const actor = "test-user";
  let bank: typeof import("../index.ts");
  let ruecknahme: typeof import("../import-zuruecknehmen.ts");
  let sql: postgres.Sql;
  let konto: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../index.ts");
    ruecknahme = await import("../import-zuruecknehmen.ts");
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts, bank_opening_balances cascade`;
    konto = (await bank.createAccount(actor, { name: "Girokonto", iban: "DE02120300000000202051" })).id;
  });

  type Import = { von: string; bis: string; ende?: number; umsaetze?: [tag: string, betrag: number][]; format?: string };
  async function importieren({ von, bis, ende, umsaetze = [], format = "camt053" }: Import): Promise<string> {
    const [zeile] = await sql<{ id: string }[]>`insert into bank_imports
        (bank_account_id, filename, sha256, format, period_from, period_to, closing_balance, added, skipped)
      values (${konto}, 'auszug', ${crypto.randomUUID()}, ${format}, ${von}, ${bis}, ${ende ?? null}, ${umsaetze.length}, 0) returning id`;
    for (const [tag, betrag] of umsaetze)
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, purpose, dedup_hash)
        values (${konto}, ${zeile!.id}, ${tag}, ${betrag}, 'EUR', 'Kundin A', '', ${crypto.randomUUID()})`;
    return zeile!.id;
  }
  const stand = async () => (await bank.listAccounts())[0]!.letzterBankstand;

  it("hält ruhige Tage am Anfang eines Abrufs nicht für einen fehlenden Auszug", async () => {
    await importieren({ von: "2026-12-01", bis: "2026-12-14", ende: 500_000, format: "fints" });
    // Die Bank nennt als Beginn den ersten Umsatz; gefragt hat OpenBuch ab dem 10.12.
    const abruf = await importieren({ von: "2026-12-18", bis: "2026-12-20", umsaetze: [["2026-12-18", -2_500]], format: "fints" });
    expect(await stand()).toEqual({ stand: 500_000, vom: "2026-12-14", danach: "luecke" });
    await sql`insert into openbuch_abruf_beginn (import_id, ab) values (${abruf}, '2026-12-10')`;
    expect(await stand()).toEqual({ stand: 497_500, vom: "2026-12-14", danach: "eingerechnet" });
  });

  it("zählt einen zurückgenommenen Import und seine Gegenzeilen nicht", async () => {
    await importieren({ von: "2026-12-01", bis: "2026-12-14", ende: 500_000 });
    const falsch = await importieren({
      von: "2026-12-14",
      bis: "2026-12-16",
      umsaetze: [
        ["2026-12-14", -1_000],
        ["2026-12-16", -2_500],
      ],
    });
    expect(await stand()).toEqual({ stand: 496_500, vom: "2026-12-14", danach: "eingerechnet" });
    await ruecknahme.nimmImportZurueck(actor, { importId: falsch, grund: "Falsche Datei" });
    await importieren({ von: "2026-12-14", bis: "2026-12-17" });
    expect(await stand()).toEqual({ stand: 500_000, vom: "2026-12-14", danach: "nichts" });
  });

  it("nimmt den Endsaldo eines zurückgenommenen Imports nicht", async () => {
    await importieren({ von: "2026-12-01", bis: "2026-12-14", ende: 500_000 });
    const falsch = await importieren({ von: "2026-12-14", bis: "2026-12-16", ende: 900_000, umsaetze: [["2026-12-15", 400_000]] });
    await ruecknahme.nimmImportZurueck(actor, { importId: falsch, grund: "Anderes Konto" });
    await importieren({ von: "2026-12-14", bis: "2026-12-17" });
    expect(await stand()).toEqual({ stand: 500_000, vom: "2026-12-14", danach: "nichts" });
  });
});
