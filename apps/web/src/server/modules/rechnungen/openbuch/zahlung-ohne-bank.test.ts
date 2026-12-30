import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { kontenkarten } from "../../../../lib/kontenkarten.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

/**
 * Verrechnung eines Guthabens mit einer anderen Rechnung (§ 387 BGB) und einbehaltene Bauabzugsteuer (§ 48 EStG): Beides ist wie eine
 * Zahlung, die Umsatzsteuer folgt je Beleg seinem eigenen Steuersatz.
 */
describe.skipIf(!testDatabaseUrl)("Zahlung ohne Bank an der Rechnung (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let vat: typeof import("../../umsatzsteuer/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let kunde: string;
  let andererKunde: string;
  const actor = "zahlung-ohne-bank";

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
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
      kontenrahmen,versteuerung) values (1,'Ausbau GmbH','gmbh','Musterstraße 1','93047','Regensburg',
      'rechnung@example.com','0941 1','198/113/10010','BY','DE89370400440532013000','DE123456788','SKR03','soll')`;
    const contacts = await import("../../stammdaten/index.ts");
    const anlegen = async (name: string) =>
      (
        await contacts.createContact(actor, {
          kundennummer: "",
          name,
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
    kunde = await anlegen("Hochbau Nord GmbH");
    andererKunde = await anlegen("Tiefbau Süd GmbH");
  });

  const rechnung = async (felder: Record<string, unknown> = {}) => {
    const entwurf = await rechnungen.createDraft(actor, {
      contactId: kunde,
      issueDate: "2026-10-05",
      serviceFrom: "2026-10-01",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Trockenbau", quantity: 1000, unit: "Psch.", unitPrice: 1_000_00, taxRate: 1900 }],
      ...felder,
    });
    return rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
  };
  const bonus = async (contactId = kunde) => {
    const { id } = await rechnungen.freieKorrekturAnlegen(actor, {
      contactId,
      issueDate: "2026-11-02",
      serviceFrom: "2026-01-01",
      serviceTo: "2026-09-30",
      taxTreatment: "regulaer",
      priceMode: "netto",
      lines: [{ description: "Bonus auf Bücher", amount: 100_00, taxRate: 700 }],
      concerns: null,
      reason: null,
      reasonPrinted: false,
    });
    return rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
  };

  const offen = async (id: string) => (await rechnungen.listInvoices("2026-12-31", id))[0]!.open;
  const kennzahlen = async (month: number) => {
    const { kz81, kz86 } = await vat.computeVatFigures({ year: 2026, month });
    return { kz81, kz86 };
  };
  const saldo = async (konten: string[]) => {
    const [zeile] = await sql`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account in ${sql(konten)}`;
    return zeile!.saldo;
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

  it.each(VERFAHREN)("$rechtsform, $kontenrahmen, $versteuerung: verrechnet ein Guthaben zu 7 % mit einer Rechnung zu 19 %", async (verfahren) => {
    await sql`update company set ${sql(verfahren)}`;
    const [r, g] = [await rechnung(), await bonus()];
    const id = crypto.randomUUID();
    const eingabe = { id, invoiceId: r.id, gegenId: g.id, datum: "2026-11-10", betrag: 107_00 };
    await bank.verrechnen(actor, eingabe);
    await bank.verrechnen(actor, eingabe);
    expect([await offen(r.id), await offen(g.id)]).toEqual([1_190_00 - 107_00, 0]);
    // Je Beleg sein Steuersatz: 107,00 brutto zu 19 % sind 89,92 netto (Ist), der Bonus mindert die 7 %
    const ist = verfahren.versteuerung === "ist";
    expect(await kennzahlen(11)).toEqual({ kz81: ist ? 89_92 : 0, kz86: -100_00 });
    expect(await saldo(["1590", "1370"])).toBe(0);
    await stimmig();

    const [zahlung] = await bank.invoicePaymentList(r.id);
    expect(zahlung).toMatchObject({ ohneBank: `Verrechnet mit ${g.number}`, verrechnet: true, amount: 107_00, reversed: false });
    await bank.zahlungZuruecknehmen(actor, zahlung!.id);
    expect([await offen(r.id), await offen(g.id)]).toEqual([1_190_00, -107_00]);
    expect(await saldo(["1590", "1370"])).toBe(0);
    await expect(bank.zahlungZuruecknehmen(actor, zahlung!.id)).rejects.toThrow("schon zurückgenommen");
    await stimmig();
  });

  it("hebt eine Verrechnung in der Bank auf beiden Seiten auf, nie nur auf einer", async () => {
    const [r, g] = [await rechnung(), await bonus()];
    await bank.verrechnen(actor, { id: crypto.randomUUID(), invoiceId: r.id, gegenId: g.id, datum: "2026-11-10", betrag: 107_00 });
    await bank.bauabzugBuchen(actor, { id: crypto.randomUUID(), invoiceId: r.id, datum: "2026-11-10", betrag: 100_00 });
    const [seite] = await bank.invoicePaymentList(g.id);
    await expect(bank.reverseAllocation(actor, seite!.id, "2026-11-12")).rejects.toThrow("an der Rechnung");
    expect([await offen(r.id), await offen(g.id)]).toEqual([983_00, 0]);

    await bank.zuordnungAufheben(actor, seite!.id, "2026-11-12");
    expect([await offen(r.id), await offen(g.id)]).toEqual([1_090_00, -107_00]);
    const steuer = (await bank.invoicePaymentList(r.id)).find((z) => z.ohneBank === "Bauabzugsteuer");
    await bank.zuordnungAufheben(actor, steuer!.id, "2026-11-12");
    expect(await offen(r.id)).toBe(1_190_00);
    expect(await saldo(["1590", "1370", "1543", "1456"])).toBe(0);
    expect(
      await sql`select t.id from bank_transactions t join bank_manual_entries e on e.transaction_id = t.id
      where e.reverses_id is null and not exists (select 1 from bank_manual_entries s where s.reverses_id = e.id)`,
    ).toHaveLength(0);
    expect(await sql`select distinct date::text from allocations where reverses_id is not null`).toEqual([{ date: "2026-11-12" }]);
    await stimmig();
  });

  it("bietet nur Belege desselben Kunden an und verrechnet nie mehr, als beide hergeben", async () => {
    const [r, g, fremd] = [await rechnung(), await bonus(), await bonus(andererKunde)];
    const beleg = await bank.offenerBeleg(r.id);
    expect((await bank.verrechenbareBelege(beleg!)).map((b) => b.id)).toEqual([g.id]);
    const verrechnen = (mehr: Partial<Parameters<typeof bank.verrechnen>[1]>) =>
      bank.verrechnen(actor, { id: crypto.randomUUID(), invoiceId: r.id, gegenId: g.id, datum: "2026-11-10", betrag: 100_00, ...mehr });
    await expect(verrechnen({ gegenId: fremd.id })).rejects.toThrow("desselben Kunden");
    await expect(verrechnen({ betrag: 107_01 })).rejects.toThrow(/Mehr als 107,00/);
    await expect(verrechnen({ datum: "2026-11-01" })).rejects.toThrow("frühestens am 02.11.2026");
    // Vom Guthaben aus geht es genauso
    await verrechnen({ invoiceId: g.id, gegenId: r.id });
    expect([await offen(r.id), await offen(g.id)]).toEqual([1_090_00, -7_00]);
  });

  it("verrechnet eine Rechnung mit ihrer eigenen Korrektur über die eigene Tabelle", async () => {
    const position = (description: string, unitPrice: number) => ({ description, quantity: 1000, unit: "Psch.", unitPrice, taxRate: 1900 });
    const r = await rechnung({ lines: [position("Trockenbau", 1_000_00), position("Anfahrt", 100_00)] });
    const [, anfahrt] = await sql`select id from invoice_lines where invoice_id = ${r.id} order by position`;
    const entwurf = await rechnungen.createCorrection(actor, r.id, "2026-11-03", { kind: "positionen", lineIds: [anfahrt!.id] });
    const korrektur = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    await bank.verrechnen(actor, { id: crypto.randomUUID(), invoiceId: r.id, gegenId: korrektur.id, datum: "2026-11-10", betrag: 119_00 });
    expect([await offen(r.id), await offen(korrektur.id)]).toEqual([1_190_00, 0]);
    expect(await sql`select id from bank_transactions`).toHaveLength(0);
    await stimmig();
  });

  it.each(VERFAHREN)("$rechtsform, $kontenrahmen, $versteuerung: Bauabzugsteuer zählt als vereinnahmt", async (verfahren) => {
    await sql`update company set ${sql(verfahren)}`;
    const r = await rechnung();
    const beleg = await bank.offenerBeleg(r.id);
    // 15 % der Gegenleistung samt Umsatzsteuer
    expect(await bank.bauabzugVorschlag(beleg!)).toEqual({ betrag: 178_50, datum: null });
    await bank.bauabzugBuchen(actor, { id: crypto.randomUUID(), invoiceId: r.id, datum: "2026-11-10", betrag: 178_50 });
    expect(await offen(r.id)).toBe(1_011_50);
    expect((await kennzahlen(11)).kz81).toBe(verfahren.versteuerung === "ist" ? 150_00 : 0);
    // Forderung an das Finanzamt, im Einzelunternehmen Privatentnahme
    expect(await saldo(["1543", "1456"])).toBe(verfahren.rechtsform === "gmbh" ? 178_50 : 0);
    expect(await saldo(["1800", "2100"])).toBe(verfahren.rechtsform === "gmbh" ? 0 : 178_50);
    await stimmig();
    const [zahlung] = await bank.invoicePaymentList(r.id);
    expect(zahlung).toMatchObject({ ohneBank: "Bauabzugsteuer", verrechnet: false });
    await bank.zahlungZuruecknehmen(actor, zahlung!.id);
    expect([await offen(r.id), await saldo(["1543", "1456", "1800", "2100"])]).toEqual([1_190_00, 0]);
    await stimmig();
  });

  it("rechnet die Bauabzugsteuer bei § 13b samt der Umsatzsteuer, die der Kunde schuldet", async () => {
    const r = await rechnung({
      taxTreatment: "bauleistung_13b",
      lines: [{ description: "Trockenbau", quantity: 1000, unit: "Psch.", unitPrice: 1_000_00, taxRate: 0 }],
    });
    expect(await bank.bauabzugVorschlag((await bank.offenerBeleg(r.id))!)).toMatchObject({ betrag: 178_50 });
  });

  it("schlägt die Bauabzugsteuer nur auf den fälligen Teil vor, abzüglich der schon erfassten", async () => {
    const r = await rechnung({ extras: { retentionPercent: 1000, retentionDue: "2126-10-01" } });
    const vorschlag = async () => bank.bauabzugVorschlag((await bank.offenerBeleg(r.id))!);
    // 10 % von 1.190 € behält der Kunde als Sicherheit und zahlt sie erst später: 15 % von 1.071 €
    expect(await vorschlag()).toEqual({ betrag: 160_65, datum: null });
    await bank.createCashInvoiceEntry(actor, { invoiceId: r.id, date: "2026-11-05", amount: 910_35 }, "2026-11-05");
    expect(await vorschlag()).toEqual({ betrag: 160_65, datum: "2026-11-05" });
    await bank.bauabzugBuchen(actor, { id: crypto.randomUUID(), invoiceId: r.id, datum: "2026-11-05", betrag: 160_65 });
    expect(await offen(r.id)).toBe(119_00);
    expect(await vorschlag()).toBeNull();
    // Wird der Einbehalt fällig, behält er darauf wieder 15 % ein
    await rechnungen.einbehaltFaelligStellen(actor, r.id, "2026-12-01");
    expect(await vorschlag()).toMatchObject({ betrag: 17_85 });
  });

  it("führt die Konten ohne Bank nirgends wie ein Bankkonto: keine IBAN, kein Bankwechsel, und der Gesamtstand bleibt stehen", async () => {
    const [r, g] = [await rechnung(), await bonus()];
    await bank.verrechnen(actor, { id: crypto.randomUUID(), invoiceId: r.id, gegenId: g.id, datum: "2026-11-10", betrag: 107_00 });
    await bank.bauabzugBuchen(actor, { id: crypto.randomUUID(), invoiceId: r.id, datum: "2026-11-10", betrag: 178_50 });
    expect(await bank.bankwechselStand(null, "2026-11-12")).toBeNull();
    const { id: giro } = await bank.createAccount(actor, { name: "Giro", iban: "DE89370400440532013000", purpose: "geschaeft" });
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, closing_balance, added, skipped, warnings)
      values (${giro}, 'Auszug', ${crypto.randomUUID()}, 'camt053', '2026-11-01', '2026-11-10', 5000, 0, 1, '[]'::jsonb)`;

    const konten = await bank.listAccounts();
    expect(konten.map(({ iban, inSumme }) => ({ iban, inSumme }))).toEqual([
      { iban: null, inSumme: false },
      { iban: "DE89370400440532013000", inSumme: true },
      { iban: null, inSumme: false },
    ]);
    expect(kontenkarten({ accounts: konten, zugaenge: [], konflikte: [], jetzt: new Date("2026-11-12") })).toMatchObject({ alle: { saldo: 5000 } });
    for (const { id, iban } of konten) {
      expect((await bank.bankwechselStand(id, "2026-11-12"))?.konto.id ?? null).toBe(iban && giro);
      const eingabe = { id, iban: "DE02120300000000202051", ab: "2026-11-12", rechnungen: false };
      if (!iban) await expect(bank.bankWechseln(actor, eingabe, "2026-11-12")).rejects.toThrow("Nur ein Konto mit IBAN");
    }
  });

  it("lässt die Konten der Verrechnung und der Bauabzugsteuer nicht von Hand füllen", async () => {
    const r = await rechnung();
    await bank.bauabzugBuchen(actor, { id: crypto.randomUUID(), invoiceId: r.id, datum: "2026-11-10", betrag: 178_50 });
    const [konto] = await sql`select id from bank_accounts where name like 'Bauabzugsteuer%'`;
    await expect(
      bank.umsatzEintragen(actor, {
        id: crypto.randomUUID(),
        bankAccountId: konto!.id,
        bookingDate: "2026-11-11",
        amount: 1_00,
        counterpartyName: "Test",
        purpose: "",
        counterpartyIban: "",
      } as Parameters<typeof bank.umsatzEintragen>[1]),
    ).rejects.toThrow("Zahlung erfassen");
  });
});
