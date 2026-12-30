import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "./test-kontierung.ts";

/*
 * Bar über 10.000 € gezahlt (§ 4 Abs. 5 Satz 1 Nr. 14 EStG, BGBl. 2026 I Nr. 408): vom Beleg bis zur Anlage EÜR und zur Körperschaftsteuer.
 * 12.000,00 € netto, 2.280,00 € Vorsteuer; die Zahlung aus der Kasse liegt nach dem 9. Juli 2027.
 */

const HEUTE = "2027-09-01";

describe.skipIf(!testDatabaseUrl)("Barzahlung über 10.000 € (Postgres)", () => {
  let documents: typeof import("./index.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let annual: typeof import("../jahreserklaerung/annual.ts");
  let kst: typeof import("../koerperschaft/koerperschaft.ts");
  let bank: typeof import("../bank/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let ebilanz: typeof import("../jahreserklaerung/ebilanz.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${HEUTE}T10:00:00Z`) });
    sql = await setupTestDb();
    documents = await import("./index.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    annual = await import("../jahreserklaerung/annual.ts");
    kst = await import("../koerperschaft/koerperschaft.ts");
    bank = await import("../bank/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    ebilanz = await import("../jahreserklaerung/ebilanz.ts");
  }, 30_000);

  afterAll(async () => {
    vi.useRealTimers();
    await sql?.end();
  });

  /** Gebuchter Beleg über 14.280,00 €, bar aus der Kasse bezahlt */
  async function bezahlt(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", rechtsform: string) {
    await leeren(sql)`truncate vat_returns, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries, journal_lines, journal_entries,
      document_splits, document_amounts, documents, corporate_tax_inputs, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, false, ${rechtsform})`;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 72]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: "maschine.jpg" });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Maschinen Huber",
        supplierUstId: "",
        invoiceNumber: "MH-1",
        documentDate: "2027-08-02",
        dueDate: null,
        category: "barzahlungNichtAbziehbar",
        payment: "bank",
        note: "",
        privateShare: 0,
        reverseCharge: null,
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 1_200_000, tax: 228_000 }],
        vorsteuerAnteil: 10_000,
      } as never),
    );
    await documents.bookDocument(actor, id);
    await bank.createCashEntry(actor, { kind: "abhebung", date: "2027-08-01", amount: 1_500_000, text: "Bargeld" }, HEUTE);
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "kasse", date: "2027-08-02", amount: 1_428_000, offen: 1_428_000 } as never, HEUTE);
    return id;
  }

  it.each([
    ["SKR03", "ist", "4652"],
    ["SKR04", "soll", "6642"],
  ] as const)("Einzelunternehmen, %s, %s: Vorsteuer ja, Gewinn nein, Anlage EÜR in der Spalte „nicht abziehbar“", async (kontenrahmen, versteuerung, konto) => {
    const id = await bezahlt(kontenrahmen, versteuerung, "einzelunternehmen");
    const [zeile] = await sql`select l.debit from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = 'document' and e.source_id = ${id} and l.account = ${konto}`;
    expect(zeile).toEqual({ debit: 1_200_000 });
    expect((await vat.computeVatFigures({ year: 2027, month: 8 })).kz66).toBe(228_000);
    const euer = await reports.euerForYear(2027);
    expect(euer).toMatchObject({ barzahlungNichtAbziehbar: 1_200_000, totalAusgaben: 228_000, gewinn: -228_000 });
    expect((await abgleich.euerAbgleich(2027)).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
    // Sonstige beschränkt abziehbare Betriebsausgaben, nicht abziehbar (E6004301), dieselbe Zeile wie die Gewerbesteuer
    expect((await annual.euerYear(2027)).figures.gewerbesteuerNichtAbziehbar).toBe(1_200_000);
  });

  it("GmbH: Hinzurechnung bei der Körperschaftsteuer und nicht abziehbar in der E-Bilanz", async () => {
    await bezahlt("SKR04", "soll", "gmbh");
    await kst.saveKapgAngaben(actor, 2027, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
    const steuern = (await kst.kapgSteuernJahr(2027))!.steuern!;
    expect(steuern.hinzurechnungen.find((z) => z.gk === "sonstige" && z.text.startsWith("Nicht abziehbare"))?.betrag).toBe(1_200_000);
    const { daten } = await ebilanz.ebilanzDaten(2027, await stammdaten.loadCompany());
    expect(daten.werte["is.netIncome.regular.operatingTC.otherCost.limitedDeductible.other.miscellaneous.nonDeductible"]).toBe(1_200_000);
  });
});
