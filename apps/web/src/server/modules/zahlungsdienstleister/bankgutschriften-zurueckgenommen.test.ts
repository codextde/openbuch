import { afterAll, beforeAll, expect, describe, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { bankreferenzUmgebung, gutschrift, JETZT, KENNUNGEN, type Umgebung, type Zeile, zahlung } from "./test-bankreferenz.ts";

const [MRZ, , NOV] = KENNUNGEN as [string, string, string];
const am = (tag: string, zeile: Zeile): Zeile => ({ ...zeile, tag });
const ZEILEN = [am("2026-03-15", zahlung(MRZ)), am("2026-03-15", gutschrift(MRZ)), am("2026-11-10", zahlung(NOV)), am("2026-11-10", gutschrift(NOV))];

const CSV = [
  `"Datum","Uhrzeit","Zeitzone","Name","Typ","Status","Währung","Brutto","Gebühr","Netto","Transaktionscode","Zugehöriger Transaktionscode","Guthaben","Auswirkung auf Guthaben"`,
  `"15.03.2026","09:14:02","MEZ","Beispiel GmbH","PayPal Express-Zahlung","Abgeschlossen","EUR","-6,99","0,00","-6,99","ZAHL${MRZ}","","-6,99","Soll"`,
  `"15.03.2026","09:14:02","MEZ","","Bankgutschrift auf PayPal-Konto","Ausstehend","EUR","6,99","0,00","6,99","GUT${MRZ}","ZAHL${MRZ}","0,00","Haben"`,
].join("\n");

describe.skipIf(!testDatabaseUrl)("PayPal-Bankgutschriften nach einem zurückgenommenen Import nachholen (Postgres)", () => {
  let u: Umgebung;
  beforeAll(async () => {
    u = await bankreferenzUmgebung();
  }, 60_000);
  afterAll(async () => {
    await u?.sql.end();
  });

  it("holt die Gutschrift, die nur in der zurückgenommenen Datei steht, und fragt nicht nach einer Dublette", async () => {
    await u.stand(ZEILEN, [], undefined, (kontoId) =>
      u.bank.importStatement(u.actor, { bytes: new TextEncoder().encode(CSV), filename: "paypal.csv" }, kontoId),
    );
    const [verbindung] = await u.sql<{ id: string }[]>`select id from psp_connections`;
    const nachholen = () =>
      u.psp.bankgutschriftenNachholen(u.actor, { id: verbindung!.id, von: "2026-01-01", bis: "2026-11-19" }, new Date(JETZT.getTime() + 3_600_000));
    expect(await nachholen()).toMatchObject({ uebernommen: 0, vorhanden: 2 });
    const [datei] = await u.sql<{ id: string }[]>`select id from bank_imports where format = 'paypal-csv'`;
    await u.bank.nimmImportZurueck(u.actor, { importId: datei!.id, grund: "falsche Datei" });
    expect(await nachholen()).toMatchObject({ uebernommen: 1, vorhanden: 1 });
    expect(await nachholen()).toMatchObject({ uebernommen: 0, vorhanden: 2 });
    const offen = await u.sql`select t.bank_reference from bank_transactions t where t.booking_date = '2026-03-15' and not haben_bank_neutralized(t.id)`;
    expect(offen).toEqual([{ bank_reference: `GUT${MRZ}` }]);
    expect(await u.sql`select 1 from bank_duplicate_reviews`).toHaveLength(0);
  });
});
