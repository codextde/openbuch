import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { DocumentInput } from "../beleg-schema.ts";

/* Storno und Neuerfassung eines Belegs mit Angaben und Zahlungen aus „Zahlung am Beleg“ */

describe.skipIf(!testDatabaseUrl)("Neuerfassung nach einem Storno (Postgres)", () => {
  let sql: postgres.Sql;
  let belege: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  const actor = "test-user";
  let nr = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("../index.ts");
    bank = await import("../../bank/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate document_cancellations, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_splits, document_amounts, documents, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY')`;
  });

  async function beleg(felder: Partial<DocumentInput> = {}, buchen = true) {
    nr++;
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nr, 9]), filename: `s-${nr}.jpg` });
    await belege.updateDocument(actor, id, {
      ...{ supplierName: "Huber IT", supplierUstId: "", invoiceNumber: `H-${nr}`, documentDate: "2026-09-10", dueDate: "2026-10-10", payment: "bank" },
      ...{ note: "", amounts: [], positions: [{ category: "software", taxRate: 1900, net: 10_000, description: "" }] },
      ...felder,
    } as DocumentInput);
    if (buchen) await belege.bookDocument(actor, id);
    return id;
  }
  const angebot = async (id: string) => (await bank.transferCandidates([id]))[0]!.skontoTerms;

  it("nimmt Skonto, IBAN und Abbuchung mit", async () => {
    const id = await beleg();
    const angaben = { iban: "DE75512108001245126199", skonto: { percent: 200, days: 10, base: null } };
    await bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: false, ...angaben });
    expect(await angebot(id)).toEqual([{ percent: 200, days: 10 }]);
    await belege.cancelDocument(actor, id, {}, "2026-09-12");
    const neu = await belege.reenterDocument(actor, id);
    expect((await bank.zahlungswegAmBeleg(neu, "2026-09-12"))?.angaben).toMatchObject(angaben);
    await belege.bookDocument(actor, neu);
    expect(await angebot(neu)).toEqual([{ percent: 200, days: 10 }]);
  });

  it("nennt eine spätere Zahlung bar oder privat als Hindernis, statt erst beim Stornieren zu scheitern", async () => {
    const id = await beleg();
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "privat", date: "2026-09-15", amount: 119_00, offen: 119_00 }, "2026-09-20");
    const { document } = (await belege.getDocument(id))!;
    expect(await belege.stornoHindernisse(document, "2026-09-20")).toEqual([expect.stringContaining("Storniere erst die Zahlung")]);
  });
});
