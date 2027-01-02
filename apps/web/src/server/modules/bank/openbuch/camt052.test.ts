import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Berichte über den Tag (CAMT.052) und der Auszug vom Abend im selben Konto; was im Bericht steht, prüft packages/import/src/openbuch/camt052.test.ts */

type Umsatz = [betrag: string, zweck: string, ref: string, tag?: string];

const ntry = ([betrag, zweck, ref, tag = "2026-07-03"]: Umsatz) =>
  `<Ntry><Amt Ccy="EUR">${betrag.replace("-", "")}</Amt><CdtDbtInd>${betrag.startsWith("-") ? "DBIT" : "CRDT"}</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${tag}</Dt></BookgDt>${ref ? `<AcctSvcrRef>${ref}</AcctSvcrRef>` : ""}<NtryDtls><TxDtls><RmtInf><Ustrd>${zweck}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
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

  beforeEach(async () => {
    await sql?.end();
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
      ["camt052", null],
      ["camt053", 43_800],
    ]);
  });

  const konto = async () => (await bank.listAccounts())[0]!;
  const ABEND = datei(
    "BkToCstmrStmt",
    [
      ["OPBD", "1000.00"],
      ["CLBD", "438.00"],
    ],
    [MIETE, EINGANG, ZWEITER],
  );

  it.each(["ITBD", "CLBD"])("senkt mit dem Bericht vom Mittag (%s) den Kontostand nicht, den der Auszug vom Abend nannte", async (code) => {
    await importieren(ABEND);
    const mittag: [string, string][] = [
      ["OPBD", "1000.00"],
      [code, "200.00"],
    ];
    expect(await importieren(datei("BkToCstmrAcctRpt", mittag, [MIETE]))).toMatchObject({ added: 0 });
    expect(await konto()).toMatchObject({ lastImport: { format: "camt053", closingBalance: 43_800 } });
    const folgetag = datei("BkToCstmrStmt", [["OPBD", "438.00"]], [["-10.00", "Porto", "R9", "2026-07-04"]]);
    expect(await importieren(folgetag)).toMatchObject({ added: 1, gap: null, warnings: [] });
    expect((await konto()).letzterBankstand).toMatchObject({ stand: 42_800 });
  });

  it("rechnet den Stand nach einem Zwischenstand vom letzten Auszug aus weiter", async () => {
    await importieren(ABEND);
    const morgen: Umsatz = ["-10.00", "Porto", "R9", "2026-07-04"];
    const e = await importieren(
      datei(
        "BkToCstmrAcctRpt",
        [
          ["OPBD", "438.00"],
          ["ITBD", "428.00"],
        ],
        [morgen],
      ),
    );
    expect(e.warnings).toEqual([expect.stringContaining("428,00")]);
    expect(await konto()).toMatchObject({ lastImport: { closingBalance: null }, letzterBankstand: { stand: 42_800, danach: "eingerechnet" } });
  });

  it("lässt eine Dublette innerhalb eines Berichts von Hand vermerken wie in einem Auszug", async () => {
    for (const [nachricht, betrag] of [
      ["BkToCstmrStmt", "-10.00"],
      ["BkToCstmrAcctRpt", "-11.00"],
    ] as const) {
      const { added } = await importieren(
        datei(
          nachricht,
          [],
          [
            [betrag, "Büro A", ""],
            [betrag, "Büro B", ""],
          ],
        ),
      );
      const ids = await sql`select id from bank_transactions where amount = ${Number(betrag) * 100}`;
      const [zeile] = await sql`select haben_bank_duplicate_import_blocked(${ids[0]!.id}::uuid, ${ids[1]!.id}::uuid, true) as gesperrt`;
      expect([added, zeile!.gesperrt]).toEqual([2, false]);
    }
  });
});
