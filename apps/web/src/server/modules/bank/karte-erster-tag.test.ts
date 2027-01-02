import { type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const BLZ = "12030000";

/** Karten führt OpenBuch nach dem Tag des Kaufs, die Bank bucht ihn oft Tage später */
describe.skipIf(!testDatabaseUrl)("Erster Tag einer Kreditkarte bei FinTS (Postgres)", () => {
  let fints: typeof import("./fints.ts");
  let abruf: typeof import("./fints-abruf.ts");
  let vorgang: typeof import("./fints-vorgang.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    fints = await import("./fints.ts");
    abruf = await import("./fints-abruf.ts");
    vorgang = await import("./fints-vorgang.ts");
  });

  beforeEach(async () => {
    await leeren(sql)`truncate fints_connections, import_sources, bank_transactions, bank_imports, bank_accounts, abruf_laeufe cascade`;
    bank = await startFintsTestbank({
      produktId: PRODUKT,
      blz: BLZ,
      bankname: "Testbank",
      konten: [],
      umsaetze: {},
      karten: [
        {
          nummer: "4998123456781234",
          name: "Visa",
          umsaetze: [
            { kauf: "2026-12-05", gebucht: "2026-12-07", betrag: "-20,00", name: "Aus der Datei", zweck: "Kauf", ref: "K1" },
            { kauf: "2026-12-08", gebucht: "2026-12-14", betrag: "-50,00", name: "Spät gebucht", zweck: "Kauf", ref: "K2" },
            { kauf: "2026-12-15", gebucht: "2026-12-16", betrag: "-30,00", name: "Danach", zweck: "Kauf", ref: "K3" },
          ],
        },
      ],
    });
    const [karte] = await sql`insert into bank_accounts (name, purpose, ledger_index, card_last4) values ('Visa', 'kreditkarte', 1, '1234') returning id`;
    const [datei] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${karte!.id}, 'visa.csv', 'a1', 'csv', 2, 0) returning id`;
    await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash) values
      (${karte!.id}, ${datei!.id}, '2026-12-05', -2000, 'Aus der Datei', 'Kauf', 'a1'), (${karte!.id}, ${datei!.id}, '2026-12-10', -1000, 'Letzter', 'Kauf', 'a2')`;
  });
  afterEach(() => bank.schliessen());
  afterAll(() => sql?.end());

  async function verbinden(fetchFrom?: string) {
    const wahl = await fints.fintsVerbinden(ACTOR, { blz: BLZ, url: bank.url, benutzer: "max", pin: "12345", fetchFrom }, "2026-12-20");
    if (wahl.art !== "verfahren") throw new Error(wahl.art);
    const schritt = await vorgang.vorgangFortsetzen(ACTOR, wahl.vorgang, { verfahren: 921 });
    if (schritt.art !== "fertig") throw new Error(schritt.art);
    return schritt;
  }
  const kaeufe = async () => (await sql`select counterparty_name as name from bank_transactions order by booking_date`).map((r) => r.name);

  it("übernimmt nach einer Datei den Kauf davor, den die Bank erst danach bucht, und holt ihre Tage nicht noch einmal", async () => {
    expect((await verbinden()).hinweise.join(" ")).not.toContain("nicht übernommen");
    expect(await kaeufe()).toEqual(["Aus der Datei", "Spät gebucht", "Letzter", "Danach"]);
    const [verbindung] = await sql`select id from fints_connections`;
    expect(await abruf.fintsAbrufen(ACTOR, verbindung!.id, "2026-12-21")).toMatchObject({ art: "fertig", ok: true });
    expect(await kaeufe()).toEqual(["Aus der Datei", "Spät gebucht", "Letzter", "Danach"]);
  });

  it("lässt vor einem selbst gewählten Tag weiter jeden Kauf weg", async () => {
    expect((await verbinden("2026-12-12")).hinweise.join(" ")).toContain("1 Umsatz vor dem 12.12.2026 nicht übernommen.");
    expect(await kaeufe()).toEqual(["Aus der Datei", "Letzter", "Danach"]);
  });
});
