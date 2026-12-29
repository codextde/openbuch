import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { DocumentInput } from "../beleg-schema.ts";

/* Skonto von Hand am Beleg: angeboten beim Überweisen, gebucht wird nichts, die Neuerfassung nimmt es mit */

describe.skipIf(!testDatabaseUrl)("Skonto am Beleg (Postgres)", () => {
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
  const stand = async (id: string) => belege.skontoAmBeleg((await belege.getDocument(id))!.document);
  const angebot = async (id: string) => (await bank.transferCandidates([id]))[0]!.skontoTerms;

  it("am Entwurf und am gebuchten Beleg: Überweisungsliste und Neuerfassung kennen es, gebucht wird nichts", async () => {
    const id = await beleg({}, false);
    await belege.skontoSpeichern(actor, id, { satz: 200, bis: "2026-09-20" });
    await belege.bookDocument(actor, id);
    expect(await angebot(id)).toEqual([{ percent: 200, days: 10 }]);
    const buchungen = await sql`select count(*)::int as n from journal_entries`;
    await belege.skontoSpeichern(actor, id, { satz: 250, bis: "2026-09-24" });
    expect(await angebot(id)).toEqual([{ percent: 250, days: 14 }]);
    expect(await sql`select count(*)::int as n from journal_entries`).toEqual(buchungen);

    await belege.cancelDocument(actor, id, {}, "2026-09-12");
    const neu = await belege.reenterDocument(actor, id);
    expect((await stand(neu)).angabe).toEqual({ satz: 250, bis: "2026-09-24" });
    await belege.skontoSpeichern(actor, neu, null);
    expect(await stand(neu)).toEqual({ angabe: null, eRechnung: [], hindernis: null });
  });

  it("lehnt ab, was sich später nicht buchen ließe", async () => {
    const id = await beleg({}, false);
    await expect(belege.skontoSpeichern(actor, id, { satz: 200, bis: "2026-09-09" })).rejects.toThrow("vor dem Belegdatum");
    const bauleistung = await beleg({ reverseCharge: "drittland" } as Partial<DocumentInput>, false);
    await expect(belege.skontoSpeichern(actor, bauleistung, { satz: 200, bis: "2026-09-20" })).rejects.toThrow("§ 13b");
    expect((await stand(bauleistung)).hindernis).toContain("§ 13b");
    const gutschrift = await beleg({ positions: [{ category: "software", taxRate: 1900, net: -5_000, description: "" }] } as Partial<DocumentInput>, false);
    await expect(belege.skontoSpeichern(actor, gutschrift, { satz: 200, bis: "2026-09-20" })).rejects.toThrow("Gutschrift");
    expect(await sql`select 1 from openbuch_beleg_angaben`).toHaveLength(0);
  });
});
