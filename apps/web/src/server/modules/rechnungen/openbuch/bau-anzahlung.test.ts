import { pruefeAmtlich } from "@haben/dokumente/amtliche-regeln";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

/**
 * Bauleistung nach § 13b Abs. 2 Nr. 4 UStG in Abschlägen: Kz 60 folgt der Zahlung (Abs. 4 Satz 2), der Rest der Schlussrechnung,
 * spätestens dem Ende des Monats nach der Leistung (Abs. 2). https://www.gesetze-im-internet.de/ustg_1980/__13b.html
 */
describe.skipIf(!testDatabaseUrl)("Abschlags- und Schlussrechnung mit Bauleistung nach § 13b (Postgres)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let vat: typeof import("../../umsatzsteuer/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let contactId: string;
  const actor = "bau-anzahlung";

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    vat = await import("../../umsatzsteuer/index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate accounting_transitions, year_closings, vat_returns, seals, audit_log, company, invoices, invoice_number_counters, contacts, journal_entries, bank_accounts, cash_entries cascade`;
    await sql`insert into company (id,name,rechtsform,strasse,plz,ort,email,telefon,steuernummer,bundesland,iban,ust_id,
      kontenrahmen,versteuerung) values (1,'Trockenbau GmbH','gmbh','Musterstraße 1','93047','Regensburg',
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

  const position = (description: string, unitPrice: number) => ({ description, quantity: 1000, unit: "Psch." as const, unitPrice, taxRate: 0 as const });

  async function festschreiben(input: { issueDate: string; serviceFrom?: string | null; variant: "abschlag" | "schluss"; betrag: number; deducts?: string[] }) {
    const { betrag, issueDate, serviceFrom = null, variant, deducts = [] } = input;
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate,
      serviceFrom,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      variant,
      advanceType: variant === "abschlag" ? "anzahlung" : null,
      taxTreatment: "bauleistung_13b",
      deducts,
      lines: [position(variant === "abschlag" ? "1. Abschlag Trockenbau" : "Trockenbauarbeiten", betrag)],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  const zahlen = (invoiceId: string, date: string, amount: number, skonto?: number) =>
    bank.createCashInvoiceEntry(actor, { invoiceId, date, amount, ...(skonto ? { skonto: true, restBetrag: skonto } : {}) }, date);

  async function erstatten(invoiceId: string, date: string, amount: number) {
    const [konto] =
      await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000') on conflict (iban) do update set name = excluded.name returning id`;
    const [lauf] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto!.id}, 'auszug.csv', ${date.padEnd(64, "0")}, 'swan', 1, 0) returning id`;
    const [umsatz] = await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, dedup_hash)
      values (${konto!.id}, ${lauf!.id}, ${date}, ${-amount}, 'Hochbau Nord GmbH', ${date}) returning id`;
    await bank.allocate(actor, { kind: "invoice", transactionId: umsatz!.id, invoiceId, amount: -amount });
  }

  const kz60 = async (year: number, ...months: number[]) =>
    Promise.all(
      months.map(async (month) => {
        const figures = await vat.computeVatFigures({ year, month });
        const quellen = figures.revenue.filter((q) => q.treatment === "bauleistung_13b").reduce((sum, q) => sum + q.base, 0);
        expect(quellen, `Quellen ${month}/${year}`).toBe(figures.kz60);
        return figures.kz60;
      }),
    );

  const erloes = async (von: string, bis: string, konto: string) => {
    const [row] = await sql`select coalesce(sum(l.credit-l.debit),0)::int as summe from journal_entries e join journal_lines l on l.entry_id=e.id
      where e.date >= ${von} and e.date < ${bis} and l.account=${konto}`;
    return row!.summe as number;
  };

  async function stimmig(...jahre: number[]) {
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
    for (const jahr of jahre) expect(auswertungen.abweichungen((await auswertungen.abgleichJahr(jahr, "2027-12-31")).zeilen)).toEqual([]);
  }

  const VERFAHREN = [
    { rechtsform: "gmbh", kontenrahmen: "SKR03", versteuerung: "soll", konto: "8337" },
    { rechtsform: "gmbh", kontenrahmen: "SKR04", versteuerung: "ist", konto: "4337" },
    { rechtsform: "einzelunternehmen", kontenrahmen: "SKR03", versteuerung: "ist", konto: "8337" },
    { rechtsform: "einzelunternehmen", kontenrahmen: "SKR04", versteuerung: "soll", konto: "4337" },
  ] as const;

  it.each(VERFAHREN)("$rechtsform, $kontenrahmen, $versteuerung: gezahlter Teil mit der Zahlung, Rest mit der Schlussrechnung", async (verfahren) => {
    const { rechtsform, kontenrahmen, versteuerung, konto } = verfahren;
    await sql`update company set rechtsform=${rechtsform}, kontenrahmen=${kontenrahmen}, versteuerung=${versteuerung}`;
    const abschlag = await festschreiben({ issueDate: "2026-11-20", variant: "abschlag", betrag: 10_000_00 });
    expect({ net: abschlag.net, tax: abschlag.tax, gross: abschlag.gross }).toEqual({ net: 10_000_00, tax: 0, gross: 10_000_00 });
    expect(await kz60(2026, 11)).toEqual([0]);
    await zahlen(abschlag.id, "2026-12-12", 6_000_00);
    expect(await kz60(2026, 11, 12)).toEqual([0, 6_000_00]);

    const schluss = await festschreiben({ issueDate: "2027-02-10", serviceFrom: "2027-01-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    expect({ net: schluss.net, tax: schluss.tax, gross: schluss.gross }).toEqual({ net: 20_000_00, tax: 0, gross: 20_000_00 });
    // Rest der Schlussrechnung 20.000 € und der noch offene Abschlag 4.000 € mit der Rechnung, spätere Zahlungen nicht noch einmal
    await zahlen(abschlag.id, "2027-03-05", 4_000_00);
    await zahlen(schluss.id, "2027-03-05", 20_000_00);
    expect(await kz60(2027, 1, 2, 3)).toEqual([0, 24_000_00, 0]);
    // Bilanz: Erlös mit der Leistung; EÜR im Hauptbuch mit den Rechnungen
    if (rechtsform === "gmbh") {
      expect(await erloes("2026-01-01", "2027-01-01", konto)).toBe(0);
      expect(await erloes("2027-01-01", "2027-02-01", konto)).toBe(30_000_00);
    } else expect(await erloes("2026-01-01", "2028-01-01", konto)).toBe(30_000_00);
    await stimmig(2026, 2027);
  });

  it("meldet bei später Schlussrechnung spätestens am Ende des Monats nach der Leistung", async () => {
    const abschlag = await festschreiben({ issueDate: "2026-11-20", variant: "abschlag", betrag: 10_000_00 });
    await zahlen(abschlag.id, "2026-12-12", 10_000_00);
    await festschreiben({ issueDate: "2027-04-02", serviceFrom: "2027-01-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    expect(await kz60(2026, 12)).toEqual([10_000_00]);
    expect(await kz60(2027, 1, 2, 3, 4)).toEqual([0, 20_000_00, 0, 0]);
    await stimmig(2026, 2027);
  });

  it.each(["gmbh", "einzelunternehmen"])("%s: nimmt eine bezahlte Anzahlung erst mit der Rückzahlung zurück (§ 17 Abs. 2 Nr. 2 UStG)", async (rechtsform) => {
    await sql`update company set rechtsform=${rechtsform}, versteuerung='ist'`;
    const abschlag = await festschreiben({ issueDate: "2026-09-01", variant: "abschlag", betrag: 10_000_00 });
    await zahlen(abschlag.id, "2026-10-12", 10_000_00);
    const storno = await invoices.cancelInvoice(actor, abschlag.id, "2026-11-03");
    expect(await kz60(2026, 9, 10, 11, 12)).toEqual([0, 10_000_00, 0, 0]);
    await erstatten(storno.id, "2026-12-01", 10_000_00);
    expect(await kz60(2026, 9, 10, 11, 12)).toEqual([0, 10_000_00, 0, -10_000_00]);
    await stimmig(2026);
  });

  it.each(["gmbh", "einzelunternehmen"])("%s: Skonto auf den Abschlag mindert Kz 60", async (rechtsform) => {
    await sql`update company set rechtsform=${rechtsform}, kontenrahmen='SKR04'`;
    const abschlag = await festschreiben({ issueDate: "2026-09-01", variant: "abschlag", betrag: 10_000_00 });
    await zahlen(abschlag.id, "2026-10-12", 9_800_00, 200_00);
    await festschreiben({ issueDate: "2026-12-01", serviceFrom: "2026-11-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    expect(await kz60(2026, 9, 10, 11, 12)).toEqual([0, 9_800_00, 0, 20_000_00]);
    await stimmig(2026);
  });

  it("storniert die Schlussrechnung: der bezahlte Abschlag bleibt gemeldet, der Rest fällt weg", async () => {
    await sql`update company set rechtsform='einzelunternehmen', versteuerung='ist'`;
    const abschlag = await festschreiben({ issueDate: "2026-07-01", variant: "abschlag", betrag: 10_000_00 });
    await zahlen(abschlag.id, "2026-07-12", 6_000_00);
    const schluss = await festschreiben({ issueDate: "2026-09-10", serviceFrom: "2026-08-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    await invoices.cancelInvoice(actor, schluss.id, "2026-10-05");
    expect(await kz60(2026, 7, 8, 9, 10)).toEqual([6_000_00, 0, 24_000_00, -24_000_00]);
    await stimmig(2026);
  });

  it("meldet nach Storno und neuer Schlussrechnung im Monat der neuen, nicht noch einmal rückwirkend", async () => {
    await sql`update company set rechtsform='einzelunternehmen'`;
    const abschlag = await festschreiben({ issueDate: "2026-03-01", variant: "abschlag", betrag: 10_000_00 });
    await zahlen(abschlag.id, "2026-03-12", 6_000_00);
    const schluss = (issueDate: string) =>
      festschreiben({ issueDate, serviceFrom: "2026-04-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    const erste = await schluss("2026-05-10");
    await invoices.cancelInvoice(actor, erste.id, "2026-06-05");
    const zweite = await schluss("2026-07-08");
    expect(await kz60(2026, 3, 4, 5, 6, 7)).toEqual([6_000_00, 0, 24_000_00, -24_000_00, 24_000_00]);
    // Und noch einmal
    await invoices.cancelInvoice(actor, zweite.id, "2026-08-03");
    await schluss("2026-09-01");
    expect(await kz60(2026, 5, 6, 7, 8, 9)).toEqual([24_000_00, -24_000_00, 24_000_00, -24_000_00, 24_000_00]);
    await stimmig(2026);
  });

  it("macht es bei einer einfachen Rechnung genauso; eine andere Leistung zählt weiter spätestens im Folgemonat", async () => {
    const rechnung = async (issueDate: string, serviceFrom: string) => {
      const draft = await invoices.createDraft(actor, {
        contactId,
        issueDate,
        serviceFrom,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        taxTreatment: "bauleistung_13b",
        lines: [position("Trockenbauarbeiten", 24_000_00)],
      });
      return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    };
    const erste = await rechnung("2026-05-10", "2026-04-20");
    await invoices.cancelInvoice(actor, erste.id, "2026-06-05");
    await rechnung("2026-07-08", "2026-04-20");
    expect(await kz60(2026, 4, 5, 6, 7)).toEqual([0, 24_000_00, -24_000_00, 24_000_00]);
    await rechnung("2026-07-09", "2026-04-21");
    expect(await kz60(2026, 4, 5, 6, 7)).toEqual([0, 48_000_00, -24_000_00, 24_000_00]);
    await stimmig(2026);
  });

  const korrigieren = async (invoiceId: string, issueDate: string, betrag: number) => {
    const { id } = await invoices.createCorrection(actor, invoiceId, issueDate);
    await invoices.updateDraft(actor, id, {
      ...(await invoices.getInvoice(id))!.invoice,
      deliveryAddress: null,
      lines: [position("Nachlass auf den Abschlag", -betrag)],
    } as Parameters<typeof invoices.updateDraft>[2]);
    return invoices.finalizeInvoice(actor, id, kleinunternehmerStand);
  };

  it.each(["gmbh", "einzelunternehmen"])("%s: ersetzt die stornierte Schlussrechnung auch nach einer Korrektur am Abschlag", async (rechtsform) => {
    await sql`update company set rechtsform=${rechtsform}`;
    const abschlag = await festschreiben({ issueDate: "2026-07-01", variant: "abschlag", betrag: 10_000_00 });
    await korrigieren(abschlag.id, "2026-07-05", 1_000_00);
    await zahlen(abschlag.id, "2026-07-12", 9_000_00);
    const schluss = (issueDate = "2026-09-10", betrag = 30_000_00) =>
      festschreiben({ issueDate, serviceFrom: "2026-08-20", variant: "schluss", betrag, deducts: [abschlag.id] });
    const erste = await schluss();
    expect(erste.gross).toBe(21_000_00);
    await invoices.cancelInvoice(actor, erste.id, "2026-09-10");
    const zweite = await schluss();
    expect(zweite.gross).toBe(21_000_00);
    expect(await kz60(2026, 7, 8, 9)).toEqual([9_000_00, 0, 21_000_00]);
    expect(await erloes("2026-01-01", "2027-01-01", "8337")).toBe(30_000_00);
    await stimmig(2026);

    // Erst nach dem Storno korrigiert: Der Nachlass mindert Erlös und Kz 60 mit der Korrektur, der Rest der Schlussrechnung bleibt gleich
    await invoices.cancelInvoice(actor, zweite.id, "2026-09-10");
    const nachlass = await korrigieren(abschlag.id, "2026-10-02", 1_000_00);
    if (rechtsform === "gmbh") await expect(schluss("2026-10-05", 30_000_00)).rejects.toThrow(/damit derselbe Rest offen bleibt/);
    expect((await schluss("2026-10-05", 29_000_00)).gross).toBe(21_000_00);
    expect(await erloes("2026-01-01", "2027-01-01", "8337")).toBe(29_000_00);
    // Der bezahlte Abschlag war um den Nachlass zu hoch; Kz 60 sinkt mit der Rückzahlung (§ 17 Abs. 2 Nr. 2 UStG)
    const gemeldet = async () => (await kz60(2026, 7, 8, 9, 10, 11)).reduce((summe, wert) => summe + wert, 0);
    expect(await gemeldet()).toBe(30_000_00);
    await erstatten(nachlass.id, "2026-11-02", 1_000_00);
    expect(await gemeldet()).toBe(29_000_00);
    await stimmig(2026);
  });

  it("zieht nur Abschläge mit derselben Behandlung ab und verlangt die erbrachte Leistung", async () => {
    const abschlag = await festschreiben({ issueDate: "2026-11-20", variant: "abschlag", betrag: 10_000_00 });
    await expect(
      festschreiben({ issueDate: "2026-12-01", serviceFrom: "2026-12-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] }),
    ).rejects.toThrow("Die Schlussleistung ist am Rechnungsdatum noch nicht erbracht");
    await expect(
      invoices.createDraft(actor, {
        contactId,
        issueDate: "2027-01-10",
        serviceFrom: "2027-01-05",
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        variant: "schluss",
        taxTreatment: "regulaer",
        deducts: [abschlag.id],
        lines: [{ ...position("Trockenbauarbeiten", 30_000_00), taxRate: 1900 }],
      }),
    ).rejects.toThrow("andere Umsatzsteuer-Behandlung");
  });

  it("schreibt Hinweis und Kategorie AE in Abschlags- und Schlussrechnung, ohne Umsatzsteuer", async () => {
    const abschlag = await festschreiben({ issueDate: "2026-11-20", variant: "abschlag", betrag: 10_000_00 });
    const schluss = await festschreiben({ issueDate: "2027-02-10", serviceFrom: "2027-01-20", variant: "schluss", betrag: 30_000_00, deducts: [abschlag.id] });
    for (const invoice of [abschlag, schluss]) {
      expect(invoice.xml).toContain("<ram:CategoryCode>AE</ram:CategoryCode>");
      expect(invoice.xml).toContain("Steuerschuldnerschaft des Leistungsempfängers");
      expect(invoice.xml).not.toContain("<ram:CategoryCode>S</ram:CategoryCode>");
      expect((await pruefeAmtlich(invoice.xml!))?.filter((b) => b.stufe === "fehler")).toEqual([]);
    }
  });
});
