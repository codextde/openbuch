import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { dkbCsv } from "../test-auszuege.ts";

/* Angebot, eindeutige Zahlungen ohne Klick zuzuordnen: ab der dritten von Hand, je Konto einmal */
describe.skipIf(!testDatabaseUrl)("Automatik nach gleichen Zuordnungen anbieten (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../index.ts");
  let invoices: typeof import("../../rechnungen/index.ts");
  let contacts: typeof import("../../stammdaten/contacts.ts");
  const actor = "test-user";
  const IBAN = "DE12120300001234567890";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../index.ts");
    invoices = await import("../../rechnungen/index.ts");
    contacts = await import("../../stammdaten/contacts.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_bank_automatik_angebote, sepa_transfer_items, sepa_transfers, allocations, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts,
      company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'soll', 'SKR03', 14)`;
  });

  const kunde = () =>
    contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "buchhaltung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });

  async function rechnung(contactId: string, netto: number) {
    const draft = await invoices.createDraft(actor, {
      ...(await invoices.newDraftDefaults("2026-09-25")),
      contactId,
      skonto: [],
      lines: [{ description: "Abo", quantity: 1000, unit: "Psch.", unitPrice: netto, taxRate: 1900 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  const konto = async () => (await sql<{ id: string }[]>`select id from bank_accounts where iban = ${IBAN}`)[0]!.id;
  const umsatz = async (zweck: string) => (await sql<{ id: string }[]>`select id from bank_transactions where purpose = ${zweck}`)[0]!.id;
  const angebot = async (id: string) => bank.automatikAngebot((await bank.transactionDetail(id))!);

  /** Zahlungen über je 119,00 €, nacheinander von Hand zugeordnet; liefert die Umsätze */
  async function vonHand(zwecke: (nummer: string) => string, anzahl: number, tag = 1) {
    const { id } = await kunde();
    const ids: string[] = [];
    for (const i of Array.from({ length: anzahl }, (_, n) => n)) {
      const r = await rechnung(id, 10_000);
      const zweck = `${zwecke(r.number!)} ${tag + i}`;
      await bank.importStatement(actor, dkbCsv([[`${String(tag + i).padStart(2, "0")}.10.26`, "Nordwerk Software GmbH", zweck, "119,00"]]), null);
      const transactionId = await umsatz(zweck);
      await bank.allocate(actor, { transactionId, kind: "invoice", invoiceId: r.id, amount: 119_00 });
      ids.push(transactionId);
    }
    return ids;
  }

  it("bietet sie nach der dritten Rechnung mit Nummer an, und nach der Antwort nie wieder", async () => {
    const [, zweite, dritte] = await vonHand((nummer) => `Rechnung ${nummer} vom Kunden`, 3);
    expect(await angebot(dritte!)).toEqual({ bankAccountId: await konto(), konto: expect.any(String), anzahl: 3 });
    // Auch an einer früheren: Das Angebot hängt am Konto, nicht an der Reihenfolge
    expect(await angebot(zweite!)).not.toBeNull();
    await bank.beantworteAutomatikAngebot(actor, { bankAccountId: await konto(), einschalten: false });
    expect(await angebot(dritte!)).toBeNull();
    expect((await sql`select auto_allocation_enabled as ein from bank_accounts`)[0]!.ein).toBe(false);
  });

  it("Einschalten setzt den Haken am Konto; zwei Antworten zugleich ergeben eine", async () => {
    const ids = await vonHand((nummer) => `Rechnung ${nummer} vom Kunden`, 3);
    const eingabe = { bankAccountId: await konto(), einschalten: true };
    await Promise.all([bank.beantworteAutomatikAngebot(actor, eingabe), bank.beantworteAutomatikAngebot(actor, eingabe)]);
    expect((await sql`select auto_allocation_enabled as ein from bank_accounts`)[0]!.ein).toBe(true);
    expect(await sql`select angenommen from openbuch_bank_automatik_angebote`).toEqual([{ angenommen: true }]);
    expect(await angebot(ids[2]!)).toBeNull();
  });

  it("zählt nichts mit, was die Automatik nicht bucht: ohne Rechnungsnummer, aufgehoben, am Privatkonto", async () => {
    const ohne = await vonHand(() => "Danke für die gute Arbeit", 3);
    expect(await angebot(ohne[2]!)).toBeNull();
    const mit = await vonHand((nummer) => `Rechnung ${nummer} vom Kunden`, 3, 10);
    expect(await angebot(mit[2]!)).not.toBeNull();
    // Am Umsatz ohne Nummer selbst steht nichts: Den hätte die Automatik nicht gebucht
    expect(await angebot(ohne[2]!)).toBeNull();
    const [zuordnung] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${mit[0]!}`;
    await bank.reverseAllocation(actor, zuordnung!.id, "2026-10-20");
    expect(await angebot(mit[2]!)).toBeNull();
    await expect(bank.beantworteAutomatikAngebot(actor, { bankAccountId: crypto.randomUUID(), einschalten: true })).rejects.toThrow("Konto nicht gefunden");
    await sql`update bank_accounts set purpose = 'privat'`;
    await expect(bank.beantworteAutomatikAngebot(actor, { bankAccountId: await konto(), einschalten: true })).rejects.toThrow(/nichts automatisch/);
  });

  it("Belege zählen, wenn die Abbuchung die Referenz einer Überweisung aus OpenBuch nennt", async () => {
    const documents = await import("../../belege/index.ts");
    await bank.importStatement(actor, dkbCsv([["01.10.26", "Niemand", "Kontoführung", "-1,00"]]), null);
    const bankAccountId = await konto();
    const bezahlt: string[] = [];
    for (const n of [1, 2, 3]) {
      const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, n]);
      const { id: documentId } = await documents.uploadDocument(actor, { bytes, filename: `L-${n}.jpg` });
      await documents.updateDocument(
        actor,
        documentId,
        mitKontierung({
          supplierName: "Papierhaus Nord GmbH",
          supplierUstId: "",
          invoiceNumber: `L-${n}`,
          documentDate: "2026-09-15",
          dueDate: null,
          category: "software",
          payment: "bank",
          note: "",
          amounts: [{ taxRate: 1900, net: 100_00, tax: 19_00 }],
        }),
      );
      await documents.bookDocument(actor, documentId);
      const referenz = `HABENTEST000${n}`;
      const [datei] = await sql<
        { id: string }[]
      >`insert into sepa_transfers (bank_account_id, message_id, execution_date, number_of_transactions, control_sum, xml)
        values (${bankAccountId}, ${`M-${n}`}, '2026-10-01', 1, 11900, '<Document/>') returning id`;
      await sql`insert into sepa_transfer_items (transfer_id, document_id, end_to_end_id, amount, creditor_name, creditor_iban, remittance)
        values (${datei!.id}, ${documentId}, ${referenz}, 11900, 'Papierhaus Nord GmbH', 'DE02100100100006820101', ${`L-${n}`})`;
      const zweck = `EREF: ${referenz} Papier ${n}`;
      await bank.importStatement(actor, dkbCsv([[`0${n + 1}.10.26`, "Papierhaus Nord GmbH", zweck, "-119,00"]]), null);
      const transactionId = await umsatz(zweck);
      await bank.allocate(actor, { transactionId, kind: "document", documentId, amount: -119_00 });
      bezahlt.push(transactionId);
      expect(await angebot(transactionId)).toEqual(n < 3 ? null : { bankAccountId, konto: expect.any(String), anzahl: 3 });
    }
  });
});
