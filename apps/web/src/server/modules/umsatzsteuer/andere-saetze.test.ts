import { JOURNAL_KENNZAHLEN } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Umsätze und Erwerbe zu 16 % und 5 % aus dem 2. Halbjahr 2020: Rechnung, Zahlung, Skonto und Erwerb stehen in Kz 35/36 und
 * 95/98 der Voranmeldung, in der Datei für ELSTER und in der Umsatzsteuererklärung (USt 2 A 2026 Zeilen 33 und 60).
 */
function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

describe.skipIf(!testDatabaseUrl)("Umsätze und Erwerbe zu 16 % und 5 % (Postgres)", () => {
  let vat: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let jahr: typeof import("../jahreserklaerung/ust-erklaerung.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let elster: typeof import("@haben/elster");
  let sql: postgres.Sql;
  const actor = "andere-saetze";
  // let: zählt die Dateien, damit jede ihren eigenen Hash hat
  let datei = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    vat = await import("./index.ts");
    bank = await import("../bank/index.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
    jahr = await import("../jahreserklaerung/ust-erklaerung.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    elster = await import("@haben/elster");
  });
  afterAll(async () => {
    await sql?.end();
  });

  async function firma(versteuerung: "ist" | "soll", kontenrahmen: "SKR03" | "SKR04") {
    await leeren(sql)`truncate vat_return_submissions, vat_return_filings, vat_returns, write_offs, allocations, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, document_amounts, documents, invoice_lines, invoices, invoice_number_counters,
      contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
  }

  /** 1.000 € zu 16 % und 200 € zu 5 %, brutto 1.370 € */
  async function rechnung(serviceFrom: string) {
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
      issueDate: "2026-02-10",
      serviceFrom,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [
        { description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1600 },
        { description: "Fachbuch", quantity: 1000, unit: "Stk.", unitPrice: 20_000, taxRate: 500 },
      ],
    });
    return { draft, fest: () => invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand) };
  }

  async function zahlung(invoiceId: string, amount: number, betrag: string) {
    const zeile = ["05.03.26", "05.03.26", "Gebucht", "Nordwerk", "Testfirma", "RG alt", "Eingang", "DE02100100100006820101", betrag, "", "", ""];
    await bank.importStatement(actor, { bytes: dkbCsv([zeile]), filename: "maerz.csv" }, null);
    const [tx] = await sql`select id from bank_transactions where purpose = 'RG alt'`;
    await bank.allocate(actor, { kind: "invoice", transactionId: tx!.id, invoiceId, amount });
  }

  async function erwerb(documentDate: string, serviceFrom: string, net: number) {
    datei++;
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, datei, 7]), filename: `erwerb-${datei}.jpg` });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Hollandse Hardware B.V.",
        supplierUstId: "NL123456789B01",
        invoiceNumber: `NL-${datei}`,
        documentDate,
        serviceFrom,
        serviceTo: null,
        dueDate: null,
        category: "wareneinkauf",
        payment: "bank",
        note: "",
        reverseCharge: "ig_erwerb",
        amounts: [{ taxRate: 1600, net, tax: Math.round((net * 1600) / 10_000) }],
      }),
    );
    await documents.bookDocument(actor, id);
    return id;
  }

  const kennzahlen = async (month: number, year = 2026) => {
    const f = await vat.computeVatFigures({ year, month });
    return Object.fromEntries(JOURNAL_KENNZAHLEN.filter((k) => f[k] !== 0).map((k) => [k, f[k]]));
  };

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      it(`Rechnung über eine Leistung von 2020 steht in Kz 35/36 (${kontenrahmen}, ${versteuerung})`, async () => {
        await firma(versteuerung, kontenrahmen);
        const { fest } = await rechnung("2020-10-01");
        const { id } = await fest();
        const wie = { kz35: 120_000, kz36: 17_000 };
        // Soll: im Monat der Leistung (§ 13 Abs. 1 Nr. 1 Buchst. a UStG), Ist: mit der Zahlung
        const monat = versteuerung === "ist" ? { year: 2026, month: 3 } : { year: 2020, month: 10 };
        await zahlung(id, 137_000, "1.370,00");
        expect(await kennzahlen(monat.month, monat.year)).toEqual(wie);
        expect(await kennzahlen(2)).toEqual({});
        expect(await vat.saveDraft(actor, monat, { mode: "berechnet" })).toMatchObject({ ...wie, kz95: 0, kz98: 0, kz83: 17_000 });
        // Umsatzsteuererklärung: Bemessung in vollen Euro, die Steuer wie gebucht
        const { figures, steuer } = await jahr.ustYear(monat.year);
        expect(figures).toMatchObject({ base19: 0, base7: 0, ...wie });
        expect(steuer).toBe(17_000);
        expect(elster.ustErklaerungResult(figures).steuer).toBe(17_000);
        // Rechnung und Journal stimmen überein
        expect(abgleich.abweichungen((await abgleich.vatAbgleich(monat)).zeilen)).toEqual([]);
      });
    }

    it(`Gutschrift zu einem Erwerb von 2020 mindert Kz 95/98 (${kontenrahmen})`, async () => {
      await firma("soll", kontenrahmen);
      await erwerb("2026-02-05", "2020-09-10", -50_000);
      expect(await kennzahlen(2)).toEqual({ kz95: -50_000, kz98: -8_000, kz61: -8_000 });
      const { figures } = await jahr.ustYear(2026);
      expect(figures).toMatchObject({ kz95: -50_000, kz98: -8_000, kz61: -8_000 });
    });
  }

  it("eine Leistung von heute gibt es nicht mit 16 %", async () => {
    await firma("soll", "SKR04");
    const { draft, fest } = await rechnung("2026-02-01");
    await expect(fest()).rejects.toThrow("16 %");
    expect((await invoices.finalizeIssues(draft.id)).join(" ")).toContain("16 %");
  });
});
