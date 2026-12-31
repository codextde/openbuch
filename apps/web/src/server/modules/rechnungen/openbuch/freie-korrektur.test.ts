import { pruefeAmtlich } from "@haben/dokumente/amtliche-regeln";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

/**
 * Rechnungskorrektur ohne Rechnung in den Büchern: Die Umsatzsteuer sinkt mit der Auszahlung oder Verrechnung, bei Soll wie bei Ist
 * (Abschn. 17.1 Abs. 2 Satz 3 UStAE), je Steuersatz (§ 17 Abs. 4 UStG).
 */
describe.skipIf(!testDatabaseUrl)("Freie Rechnungskorrektur und Grund (Postgres)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let vat: typeof import("../../umsatzsteuer/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let buchhaltung: typeof import("../../buchhaltung/index.ts");
  let db: typeof import("../../../db/index.ts").db;
  let contactId: string;
  const actor = "freie-korrektur";

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ db } = await import("../../../db/index.ts"));
    invoices = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    vat = await import("../../umsatzsteuer/index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
    buchhaltung = await import("../../buchhaltung/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate accounting_transitions, year_closings, vat_returns, seals, audit_log, company, invoices, invoice_number_counters, contacts, journal_entries, bank_accounts, cash_entries, openbuch_stornogruende cascade`;
    await sql`insert into company (id,name,rechtsform,strasse,plz,ort,email,telefon,steuernummer,bundesland,iban,ust_id,
      kontenrahmen,versteuerung) values (1,'Baustoffe GmbH','gmbh','Musterstraße 1','93047','Regensburg',
      'rechnung@example.com','0941 1','198/113/10010','BY','DE89370400440532013000','DE123456788','SKR03','soll')`;
    const contacts = await import("../../stammdaten/index.ts");
    contactId = (
      await contacts.createContact(actor, {
        kundennummer: "",
        name: "Hochbau Nord GmbH",
        strasse: "Baustraße 1",
        plz: "20095",
        ort: "Hamburg",
        land: "DE",
        email: "rechnung@example.org",
        ustId: "DE136695976",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  type Eingabe = Parameters<typeof invoices.freieKorrekturAnlegen>[1];
  const bonus = (mehr: Partial<Eingabe> = {}): Eingabe => ({
    contactId,
    issueDate: "2026-11-20",
    serviceFrom: "2026-01-01",
    serviceTo: "2026-10-31",
    taxTreatment: "regulaer",
    priceMode: "netto",
    lines: [
      { description: "Bonus 2 % auf Lieferungen zu 19 %", amount: 200_00, taxRate: 1900 },
      { description: "Bonus 2 % auf Lieferungen zu 7 %", amount: 100_00, taxRate: 700 },
    ],
    concerns: null,
    reason: null,
    reasonPrinted: false,
    ...mehr,
  });
  async function festgeschrieben(mehr: Partial<Eingabe> = {}) {
    const { id } = await invoices.freieKorrekturAnlegen(actor, bonus(mehr));
    return invoices.finalizeInvoice(actor, id, kleinunternehmerStand);
  }

  async function erstatten(invoiceId: string, date: string, amount: number) {
    const [konto] =
      await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000') on conflict (iban) do update set name = excluded.name returning id`;
    const [lauf] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto!.id}, 'auszug.csv', ${date.padEnd(64, "0")}, 'swan', 1, 0) returning id`;
    const [umsatz] = await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, dedup_hash)
      values (${konto!.id}, ${lauf!.id}, ${date}, ${-amount}, 'Hochbau Nord GmbH', ${date}) returning id`;
    await bank.allocate(actor, { kind: "invoice", transactionId: umsatz!.id, invoiceId, amount: -amount });
  }

  const kennzahlen = async (month: number) => {
    const { kz81, kz86, kz60 } = await vat.computeVatFigures({ year: 2026, month });
    return { kz81, kz86, kz60 };
  };

  async function stimmig() {
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
    expect(auswertungen.abweichungen((await auswertungen.abgleichJahr(2026, "2026-12-31")).zeilen)).toEqual([]);
  }

  const VERFAHREN = [
    { rechtsform: "gmbh", kontenrahmen: "SKR03", versteuerung: "soll" },
    { rechtsform: "gmbh", kontenrahmen: "SKR04", versteuerung: "ist" },
    { rechtsform: "einzelunternehmen", kontenrahmen: "SKR03", versteuerung: "ist" },
    { rechtsform: "einzelunternehmen", kontenrahmen: "SKR04", versteuerung: "soll" },
  ] as const;

  // Vordruck USt 1 A 2026 Zeile 16: Berichtigungen nach § 17 UStG zu Umsätzen des 2. Halbjahrs 2020 stehen in Kz 35 und 36
  it.each(VERFAHREN)("$rechtsform, $kontenrahmen, $versteuerung: Nachlass auf eine Leistung von 2020 mindert Kz 35 und 36", async (verfahren) => {
    await sql`update company set ${sql(verfahren)}`;
    const lines = [
      { description: "Nachlass zu 16 %", amount: 200_00, taxRate: 1600 as const },
      { description: "Nachlass zu 5 %", amount: 100_00, taxRate: 500 as const },
    ];
    // Ohne Zeitraum zählt das Datum der genannten Rechnung
    const korrektur = await festgeschrieben({ serviceFrom: null, serviceTo: null, concerns: [{ number: "ALT-20", issueDate: "2020-11-03" }], lines });
    expect(korrektur).toMatchObject({ net: -300_00, tax: -37_00, gross: -337_00 });
    await erstatten(korrektur.id, "2026-12-05", 337_00);
    const f = await vat.computeVatFigures({ year: 2026, month: 12 });
    expect({ kz35: f.kz35, kz36: f.kz36, kz81: f.kz81, kz86: f.kz86 }).toEqual({ kz35: -300_00, kz36: -37_00, kz81: 0, kz86: 0 });
    await stimmig();
  });

  it("lehnt 16 % für eine Leistung von heute ab", async () => {
    await expect(festgeschrieben({ lines: [{ description: "Nachlass", amount: 100_00, taxRate: 1600 }] })).rejects.toThrow("31. Dezember 2020");
  });

  it.each(VERFAHREN)("$rechtsform, $kontenrahmen, $versteuerung: Guthaben bis zur Auszahlung, dann weniger Umsatzsteuer", async (verfahren) => {
    await sql`update company set ${sql(verfahren)}`;
    const korrektur = await festgeschrieben();
    expect({ kind: korrektur.kind, net: korrektur.net, tax: korrektur.tax, gross: korrektur.gross }).toEqual({
      kind: "korrektur",
      net: -300_00,
      tax: -45_00,
      gross: -345_00,
    });
    const [offen] = await invoices.listInvoices("2026-11-30", korrektur.id);
    expect(offen).toMatchObject({ open: -345_00, listStatus: "korrektur" });
    expect(await kennzahlen(11)).toEqual({ kz81: 0, kz86: 0, kz60: 0 });
    await stimmig();
    await erstatten(korrektur.id, "2026-12-10", 345_00);
    expect(await kennzahlen(12)).toMatchObject({ kz81: -200_00, kz86: -100_00 });
    expect((await invoices.listInvoices("2026-12-31", korrektur.id))[0]!.open).toBe(0);
    await stimmig();
  });

  it("nennt die betroffenen Rechnungen in der E-Rechnung und hält amtliche Regeln ein", async () => {
    const concerns = [
      { number: "RE-2025-17", issueDate: "2025-11-03" },
      { number: "RE-2025-21", issueDate: "2025-12-01" },
    ];
    const korrektur = await festgeschrieben({ concerns, serviceFrom: null, serviceTo: null });
    const xml = korrektur.xml!;
    expect(xml).toContain("<ram:TypeCode>381</ram:TypeCode>");
    expect([...xml.matchAll(/<ram:InvoiceReferencedDocument>\s*<ram:IssuerAssignedID>([^<]+)/g)].map((m) => m[1])).toEqual(["RE-2025-17", "RE-2025-21"]);
    expect((await pruefeAmtlich(xml))?.filter((befund) => befund.stufe === "fehler")).toEqual([]);
  });

  it("verlangt Rechnungen oder einen Zeitraum und lehnt Steuerfälle ab, deren Meldung offen ist", async () => {
    await expect(festgeschrieben({ serviceFrom: null, serviceTo: null })).rejects.toThrow(/Nenne die betroffenen Rechnungen oder den Zeitraum/);
    await expect(festgeschrieben({ concerns: [{ number: "RE-9", issueDate: "2026-11-21" }] })).rejects.toThrow(/RE-9 vom 21\.11\.2026 ist jünger/);
    await expect(festgeschrieben({ taxTreatment: "kleinunternehmer" })).rejects.toThrow(/Kleinunternehmer|§ 19/);
    await expect(festgeschrieben({ taxTreatment: "steuerfrei" as "regulaer" })).rejects.toThrow(/nur an der Rechnung selbst/);
  });

  it("lehnt eine Rechnung ab, die in OpenBuch steht, und nennt sie", async () => {
    const entwurf = await invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-05-04",
      serviceFrom: "2026-05-01",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Ziegel", quantity: 1000, unit: "Psch.", unitPrice: 100_00, taxRate: 700 }],
    });
    const rechnung = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const eigene = { number: ` ${rechnung.number!.toLowerCase()}`, issueDate: "2026-05-05" };
    // 200 € zu 19 % auf eine Rechnung über 100 € zu 7 %
    await expect(festgeschrieben({ concerns: [eigene] })).rejects.toThrow(`${rechnung.number} ist eine Rechnung aus OpenBuch`);
    expect(await invoices.eigeneRechnungen(db, { contactId, concerns: [eigene] })).toEqual([{ id: rechnung.id, number: rechnung.number }]);
    // Dieselbe Nummer aus dem früheren Programm bei einem anderen Kunden und Tag
    expect(await invoices.eigeneRechnungen(db, { contactId: crypto.randomUUID(), concerns: [eigene] })).toEqual([]);

    // Nachträglich in den Entwurf geschrieben
    const { id } = await invoices.freieKorrekturAnlegen(actor, bonus({ reason: "Jahresbonus" }));
    await sql`update openbuch_invoice_extras set concerns = ${JSON.stringify([eigene])}::text::jsonb where id = ${id}`;
    await expect(invoices.finalizeInvoice(actor, id, kleinunternehmerStand)).rejects.toThrow("aus OpenBuch");
  });

  it("mindert bei § 13b Kennzahl 60 und keine Umsatzsteuer", async () => {
    const korrektur = await festgeschrieben({
      taxTreatment: "bauleistung_13b",
      lines: [{ description: "Nachlass Trockenbau", amount: 500_00, taxRate: 1900 }],
      concerns: [{ number: "RE-2026-3", issueDate: "2026-05-04" }],
    });
    expect({ net: korrektur.net, tax: korrektur.tax }).toEqual({ net: -500_00, tax: 0 });
    expect(await kennzahlen(11)).toEqual({ kz81: 0, kz86: 0, kz60: -500_00 });
    await erstatten(korrektur.id, "2026-12-10", 500_00);
    expect(await kennzahlen(12)).toMatchObject({ kz60: 0 });
    await stimmig();
  });

  it("hält den Grund im Protokoll fest, auf Wunsch steht er auf dem Beleg", async () => {
    const still = await festgeschrieben({ reason: "Jahresbonus laut Vertrag" });
    const gedruckt = await festgeschrieben({ reason: "Falscher Betrag", reasonPrinted: true });
    expect(await buchhaltung.stornoGruende([still.id, gedruckt.id])).toEqual({ [still.id]: "Jahresbonus laut Vertrag", [gedruckt.id]: "Falscher Betrag" });
    expect(still.note).not.toContain("Jahresbonus");
    expect(gedruckt.note).toBe("Grund: Falscher Betrag");
    expect(gedruckt.xml).toContain("Grund: Falscher Betrag");
  });

  it("lässt sich stornieren, mit Grund auf dem Storno, und hebt sich auf", async () => {
    const korrektur = await festgeschrieben();
    const storno = await invoices.cancelInvoice(actor, korrektur.id, "2026-12-01", "Doppelt gestellt", true);
    expect(storno).toMatchObject({ kind: "storno", gross: 345_00, note: "Grund: Doppelt gestellt" });
    expect((await invoices.listInvoices("2026-12-31", korrektur.id))[0]).toMatchObject({ open: 0, listStatus: "storniert" });
    expect((await invoices.listInvoices("2026-12-31", storno.id))[0]!.open).toBe(0);
    expect(await kennzahlen(12)).toMatchObject({ kz81: 0 });
    await expect(invoices.createCorrection(actor, korrektur.id, "2026-12-01")).rejects.toThrow(/storniert|nur stornieren/);
    await stimmig();
  });
});
