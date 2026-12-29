import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Eigene Rechnung aus dem Beleg übernehmen (Postgres, BE-042)", () => {
  let sql: postgres.Sql;
  let uebernahme: typeof import("./gutschrift-uebernehmen.ts");
  let ausgang: typeof import("./inbox-ausgang.ts");
  const actor = "test-user";
  const pdf = new TextEncoder().encode("%PDF-1.7\n% Rechnung RE-2026-0815\n");
  let sha256: string;
  let kunde: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    uebernahme = await import("./gutschrift-uebernehmen.ts");
    ausgang = await import("./inbox-ausgang.ts");
    sha256 = await (await import("../../storage.ts")).storeFile(pdf);
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate inbox_outgoing, document_amounts, documents, invoice_lines, invoices, contacts, cost_centers, company cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen) values (1, 'Testfirma', 'ist', 'SKR03')`;
    const [contact] = await sql`insert into contacts (name, is_customer) values ('Printshop Nord GmbH', true) returning id`;
    kunde = contact!.id;
  });

  async function beleg(extraction: Record<string, unknown>): Promise<string> {
    const [doc] = await sql`insert into documents (sha256, filename, mime_type, size, supplier_name, invoice_number, document_date, currency, net, tax, gross,
        extracted_by, extraction)
      values (${sha256}, 'RE-2026-0815.pdf', 'application/pdf', ${pdf.byteLength}, 'Testfirma', 'RE-2026-0815', '2026-09-15', 'EUR', 10000, 1900, 11900,
        'ki', ${JSON.stringify(extraction)}::jsonb) returning id`;
    await sql`insert into document_amounts (document_id, tax_rate, net, tax) values (${doc!.id}, 1900, 10000, 1900)`;
    return doc!.id;
  }
  const eigene = {
    eigeneRechnung: { stufe: "sicher", konfidenz: 0.99, signale: [] },
    lieferant: "Testfirma",
    empfaenger: "Printshop Nord",
    empfaengerUstId: null,
  };

  it("wartet danach unter Rechnungen als Rechnung an den Empfänger, mit Nummer, Datum und Steuer", async () => {
    const ergebnis = await uebernahme.einliefernGutschrift(actor, await beleg(eigene), "rechnung");
    const eintrag = await ausgang.outgoingEntry((ergebnis as { postfach: string }).postfach);
    expect(eintrag).toMatchObject({ herkunft: "beleg", status: "offen", sender: "Printshop Nord" });
    expect(eintrag!.angaben).toEqual({
      number: "RE-2026-0815",
      issueDate: "2026-09-15",
      dueDate: "2026-09-15",
      contactId: kunde,
      buyerContact: { name: "Printshop Nord" },
      taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }],
      art: "rechnung",
    });
    expect(ausgang.documentTypeOf(eintrag!)).toBeNull();
  });

  it("legt nur den Beleg ab, wenn die Rechnung schon mit Nummer und Betrag unter Rechnungen steht", async () => {
    const id = await beleg(eigene);
    const [rechnung] = await sql`insert into invoices (kind, status, number, contact_id, issue_date, due_date, currency, net, tax, gross)
      values ('rechnung', 'draft', 'RE-2026-0815', ${kunde}, '2026-09-15', '2026-09-29', 'EUR', 10000, 1900, 11900) returning id`;
    await sql`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net) values (${rechnung!.id}, 1, 'Druck', 1000, 'Stk', 10000, 1900, 10000)`;
    await sql`insert into invoice_taxes (invoice_id, rate, base, tax) values (${rechnung!.id}, 1900, 10000, 1900)`;
    await sql`update invoices set status = 'final', locked_at = now() where id = ${rechnung!.id}`;
    expect(await uebernahme.einliefernGutschrift(actor, id, "rechnung")).toEqual({ schonUebernommen: true, invoiceId: rechnung!.id });
    expect((await sql`select abgelegt_grund from documents where id = ${id}`)[0]).toEqual({ abgelegt_grund: "ausgangsrechnung" });
    expect(await ausgang.listOutgoing()).toHaveLength(0);
  });

  it("nimmt nur, was als eigene Rechnung erkannt ist", async () => {
    await expect(uebernahme.einliefernGutschrift(actor, await beleg({ lieferant: "Fremde GmbH" }), "rechnung")).rejects.toThrow(/keine eigene Rechnung/);
  });
});
