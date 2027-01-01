import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Berichte über den Tag (CAMT.052) und der Auszug vom Abend im selben Konto; was im Bericht steht, prüft packages/import/src/openbuch/camt052.test.ts */

type Umsatz = [betrag: string, zweck: string, ref: string];

const ntry = ([betrag, zweck, ref]: Umsatz) =>
  `<Ntry><Amt Ccy="EUR">${betrag.replace("-", "")}</Amt><CdtDbtInd>${betrag.startsWith("-") ? "DBIT" : "CRDT"}</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-07-03</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef><NtryDtls><TxDtls><RmtInf><Ustrd>${zweck}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
const saldo = ([code, betrag]: [string, string]) =>
  `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${betrag}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-07-03</Dt></Dt></Bal>`;
const datei = (nachricht: "BkToCstmrAcctRpt" | "BkToCstmrStmt", salden: [string, string][], umsaetze: Umsatz[]) => {
  const element = nachricht === "BkToCstmrStmt" ? "Stmt" : "Rpt";
  const xml = `<Document><${nachricht}><${element}><Acct><Id><IBAN>DE12120300001234567890</IBAN></Id><Ccy>EUR</Ccy></Acct>${salden.map(saldo).join("")}${umsaetze.map(ntry).join("")}</${element}></${nachricht}></Document>`;
  return { bytes: new TextEncoder().encode(xml), filename: `${element}-${umsaetze.length}.xml` };
};

const MIETE: Umsatz = ["-800.00", "Miete Juli", "R1"];
const EINGANG: Umsatz = ["119.00", "RE-1001", "R2"];
const ZWEITER: Umsatz = ["119.00", "RE-1001", "R3"];

describe.skipIf(!testDatabaseUrl)("CAMT.052 importieren (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  const importieren = (d: ReturnType<typeof datei>) => bank.importStatement("test-user", d, null);
  const staende = async () =>
    (await sql`select format, closing_balance::int as ende from bank_imports order by created_at`).map((i) => [i.format, i.ende]) as [string, number | null][];

  it("übernimmt Mittag, Nachmittag und den Auszug vom Abend ohne doppelte Umsätze und nur mit gebuchtem Saldo", async () => {
    expect(await importieren(datei("BkToCstmrAcctRpt", [["ITAV", "5200.00"]], [MIETE]))).toMatchObject({ added: 1 });
    expect(
      await importieren(
        datei(
          "BkToCstmrAcctRpt",
          [
            ["OPBD", "1000.00"],
            ["ITBD", "319.00"],
          ],
          [MIETE, EINGANG],
        ),
      ),
    ).toMatchObject({ added: 1 });
    expect(
      await importieren(
        datei(
          "BkToCstmrStmt",
          [
            ["OPBD", "1000.00"],
            ["CLBD", "438.00"],
          ],
          [MIETE, EINGANG, ZWEITER],
        ),
      ),
    ).toMatchObject({ added: 1 });
    const [{ anzahl, summe }] = (await sql`select count(*)::int as anzahl, sum(amount)::int as summe from bank_transactions`) as unknown as [
      { anzahl: number; summe: number },
    ];
    expect([anzahl, summe]).toEqual([3, -56_200]);
    expect(await staende()).toEqual([
      ["camt052", null],
      ["camt052", 31_900],
      ["camt053", 43_800],
    ]);
  });
});
