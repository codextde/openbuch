import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Was nach einer gesendeten Voranmeldung geschieht: spätere Buchungen mit Vermerk, ein für den falschen Zeitraum
 * gemeldetes Quartal und freie Buchungen als Quelle einer Kennzahl.
 */

const HEUTE = "2026-12-01";

function kontoauszug(datum: string, zweck: string, betrag: string) {
  const zeile = [datum, datum, "Gebucht", "Testfirma", "Finanzamt Regensburg", zweck, "Ausgang", "DE76750000000075001007", betrag, "", "", ""];
  return new TextEncoder().encode(
    `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n${zeile.map((c) => `"${c}"`).join(";")}\n`,
  );
}

describe.skipIf(!testDatabaseUrl)("Voranmeldung nach dem Senden (Postgres)", () => {
  let vat: typeof import("./vat.ts");
  let zeitraum: typeof import("./zeitraum.ts");
  let zahlung: typeof import("./zahlung.ts");
  let meldung: typeof import("./nach-der-meldung.ts");
  let frei: typeof import("./freie-buchungen.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let bank: typeof import("../bank/index.ts");
  let buchhaltung: typeof import("../buchhaltung/index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    vat = await import("./vat.ts");
    zeitraum = await import("./zeitraum.ts");
    zahlung = await import("./zahlung.ts");
    meldung = await import("./nach-der-meldung.ts");
    frei = await import("./freie-buchungen.ts");
    auswertungen = await import("../auswertungen/index.ts");
    bank = await import("../bank/index.ts");
    buchhaltung = await import("../buchhaltung/index.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_ust_ersetzt, openbuch_ust_aenderung_vermerke, vat_frequencies, vat_return_filings, vat_return_submissions,
      vat_returns, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03')`;
  });

  async function rechnung(net: number, issueDate: string) {
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "a@b.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: contact.id,
      issueDate,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch." as const, unitPrice: net, taxRate: 1900 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  async function beleg(date: string, net: number, tax: number) {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, net % 256, tax % 256, 9]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: "b.jpg" });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Hetzner Online GmbH",
        supplierUstId: "",
        invoiceNumber: `R${net}`,
        documentDate: date,
        dueDate: null,
        category: "edv",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net, tax }],
      }),
    );
    await documents.bookDocument(actor, id);
    return id;
  }

  /** Speichert die Zahlen des Zeitraums und setzt sie auf gesendet */
  async function senden(year: number, month: number): Promise<string> {
    const { id } = await vat.saveDraft(actor, { year, month }, { mode: "berechnet" });
    await sql`update vat_returns set status = 'sent', sent_at = now(), locked_at = now() where id = ${id}`;
    return id;
  }

  describe("Seit der Meldung geändert", () => {
    it("nennt je Buchung Beleg, Kennzahl und Unterschied", async () => {
      await rechnung(100_000, "2026-07-10");
      const id = await senden(2026, 7);
      expect(await meldung.aenderungenNachMeldung(2026)).toEqual([]);

      const spaet = await rechnung(50_000, "2026-07-20");
      const documentId = await beleg("2026-07-25", 10_000, 1_900);
      await rechnung(70_000, "2026-08-02");
      const [juli, ...weitere] = await meldung.aenderungenNachMeldung(2026);
      expect(weitere).toEqual([]);
      expect(juli).toMatchObject({ period: { year: 2026, month: 7 }, vatReturnId: id, ohneBuchung: [] });
      expect(
        juli!.aenderungen.map((a) => ({ beleg: `${a.sourceType} ${a.sourceId}`, kennzahlen: a.kennzahlen, steuer: a.steuer, erledigt: a.erledigt })),
      ).toEqual([
        { beleg: `document ${documentId}`, kennzahlen: [{ kz: "66", betrag: 1_900 }], steuer: -1_900, erledigt: null },
        { beleg: `invoice ${spaet.id}`, kennzahlen: [{ kz: "81", betrag: 50_000 }], steuer: 9_500, erledigt: null },
      ]);
    }, 60_000);

    it("vermerkt mit Begründung, nimmt das zurück und bleibt nachlesbar", async () => {
      await rechnung(100_000, "2026-07-10");
      const vatReturnId = await senden(2026, 7);
      await rechnung(50_000, "2026-07-20");
      const lesen = async () => (await meldung.aenderungenNachMeldung(2026))[0]!.aenderungen;
      const entryIds = (await lesen()).map((a) => a.entryId);
      const monat = async () => (await auswertungen.monatsVorpruefung({ year: 2026, month: 7 }, HEUTE)).voranmeldung;
      expect(await monat()).toMatchObject({ stand: "abgegeben", geaendert: ["Kz 81", "Kz 83"] });

      expect(meldung.aenderungErledigtSchema.safeParse({ vatReturnId, entryIds, erledigt: true, begruendung: " " }).success).toBe(false);
      await meldung.aenderungVermerken(actor, { vatReturnId, entryIds, erledigt: true, begruendung: "Geht in die Jahreserklärung" });
      expect((await lesen()).map((a) => a.erledigt?.begruendung)).toEqual(["Geht in die Jahreserklärung"]);
      expect(await monat()).toMatchObject({ stand: "abgegeben", geaendert: [] });

      await meldung.aenderungVermerken(actor, { vatReturnId, entryIds, erledigt: false, begruendung: "" });
      expect((await lesen()).map((a) => a.erledigt)).toEqual([null]);
      expect(await sql`select erledigt, begruendung, created_by from openbuch_ust_aenderung_vermerke order by created_at`).toEqual([
        { erledigt: true, begruendung: "Geht in die Jahreserklärung", created_by: actor },
        { erledigt: false, begruendung: "", created_by: actor },
      ]);
      await expect(sql`delete from openbuch_ust_aenderung_vermerke`).rejects.toThrow();
      await expect(sql`update openbuch_ust_aenderung_vermerke set begruendung = 'x'`).rejects.toThrow();
    }, 60_000);

    it("lehnt einen Vermerk zu einer Buchung ab, die schon gemeldet war", async () => {
      await rechnung(100_000, "2026-07-10");
      const [gemeldet] = await sql`select id from journal_entries`;
      const vatReturnId = await senden(2026, 7);
      await expect(meldung.aenderungVermerken(actor, { vatReturnId, entryIds: [gemeldet!.id], erledigt: true, begruendung: "Test" })).rejects.toThrow(
        "kam nicht nach der Voranmeldung",
      );
    }, 60_000);

    it("zählt nach einer Berichtigung nur, was nach ihr kam", async () => {
      await rechnung(100_000, "2026-07-10");
      await senden(2026, 7);
      await rechnung(50_000, "2026-07-20");
      await vat.createCorrection(actor, { year: 2026, month: 7 });
      await senden(2026, 7);
      expect(await meldung.aenderungenNachMeldung(2026)).toEqual([]);
    }, 60_000);
  });

  describe("Falscher Zeitraum gemeldet", () => {
    const monatlich = { year: 2026, fromMonth: 1, frequency: "monatlich" } as const;
    const quartal = { year: 2026, fromMonth: 1, frequency: "vierteljaehrlich" } as const;

    it("ersetzt nach der Rückfrage das Quartal durch die Monate, samt Posten und Zahlung, und wieder zurück", async () => {
      await zeitraum.saveFrequency(actor, quartal);
      await rechnung(100_000, "2026-07-10");
      await rechnung(200_000, "2026-08-10");
      const id = await senden(2026, 43);
      await bank.importStatement(actor, { bytes: kontoauszug("12.10.26", "USt 3. Quartal 2026", "-190,00"), filename: "a.csv" }, null);
      const [umsatz] = await sql`select id from bank_transactions`;
      await bank.allocate(actor, { kind: "ustva", transactionId: umsatz!.id, vatReturnId: id, amount: -19_000 });

      expect(await zeitraum.unpassendeVoranmeldungen(monatlich)).toBe("3. Quartal 2026");
      await expect(zeitraum.saveFrequency(actor, monatlich)).rejects.toThrow("3. Quartal 2026");
      expect(await zeitraum.loadFrequencies()).toMatchObject([quartal]);

      expect((await zeitraum.saveFrequency(actor, monatlich, true)).orphanedDrafts).toEqual([]);
      expect(await zeitraum.abgegebeneZeitraeume()).toEqual([]);
      expect((await zahlung.ustvaPosten()).posten).toEqual([]);

      // Jetzt die Monate: Die Zahlung zum Quartal zählt für den ersten von ihnen
      const juli = await senden(2026, 7);
      const august = await senden(2026, 8);
      expect((await zahlung.ustvaPosten()).posten.map((p) => ({ id: p.vatReturnId, betrag: p.betrag, offen: p.offen }))).toEqual([
        { id: juli, betrag: 19_000, offen: 0 },
        { id: august, betrag: 38_000, offen: 38_000 },
      ]);
      // Die gesendete Anmeldung selbst bleibt, wie sie ist (GoBD)
      expect(await sql`select status, month from vat_returns where id = ${id}`).toEqual([{ status: "sent", month: 43 }]);

      // Zurück zum Quartal: Die Monate zählen nicht mehr, das Quartal wieder
      expect(await zeitraum.unpassendeVoranmeldungen(quartal)).toBe("Juli 2026, August 2026");
      await zeitraum.saveFrequency(actor, quartal, true);
      expect((await zahlung.ustvaPosten()).posten.map((p) => ({ id: p.vatReturnId, offen: p.offen }))).toEqual([{ id, offen: 38_000 }]);
      const log = await sql`select vat_return_id, ersetzt, created_by from openbuch_ust_ersetzt order by created_at, ersetzt`;
      expect(log.filter((z) => z.vat_return_id === id).map((z) => z.ersetzt)).toEqual([true, false]);
      expect(log.every((z) => z.created_by === actor)).toBe(true);
      await expect(sql`update openbuch_ust_ersetzt set ersetzt = false`).rejects.toThrow();
    }, 90_000);

    it("lässt eine passende Anmeldung stehen und fragt dann nicht", async () => {
      await rechnung(100_000, "2026-02-10");
      const id = await senden(2026, 2);
      const abApril = { year: 2026, fromMonth: 4, frequency: "vierteljaehrlich" } as const;
      expect(await zeitraum.unpassendeVoranmeldungen(abApril)).toBe("");
      await zeitraum.saveFrequency(actor, abApril, true);
      expect((await zahlung.ustvaPosten()).posten.map((p) => p.vatReturnId)).toEqual([id]);
      expect(await sql`select 1 from openbuch_ust_ersetzt`).toEqual([]);
    }, 60_000);
  });

  it("freie Buchungen stehen als Quelle bei ihrer Kennzahl", async () => {
    await rechnung(100_000, "2026-07-10");
    const id = await buchhaltung.createManualEntry(
      actor,
      {
        date: "2026-07-31",
        description: "Sachentnahme Juli",
        lines: [
          { account: "1880", debit: 11_900, credit: 0 },
          { account: "8910", debit: 0, credit: 11_900, taxCode: "USt19" },
        ],
      },
      HEUTE,
    );
    expect(await frei.freieQuellen({ year: 2026, month: 7 })).toEqual({
      "81": [{ type: "frei", entryId: id, date: "2026-07-31", text: "Sachentnahme Juli", base: 10_000, tax: 1_900 }],
    });
    expect(await frei.freieQuellen({ year: 2026, month: 8 })).toEqual({});
  }, 60_000);
});
