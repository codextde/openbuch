import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

const kopf = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
const umsatz = (tag: string, name: string, zweck: string, betrag: string) =>
  [tag, tag, "Gebucht", name, name, zweck, betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""].map((c) => `"${c}"`).join(";");
const dkbCsv = (zeilen: string[]) =>
  new TextEncoder().encode(
    `\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 01.03.2026:";"10.000,00 €"\n""\n${[kopf, ...zeilen].join("\n")}\n`,
  );

describe.skipIf(!testDatabaseUrl)("Offene-Posten-Liste (Postgres)", () => {
  let bank: typeof import("../bank/index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let mahnwesen: typeof import("../rechnungen/dunning.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let liste: typeof import("./offene-posten-liste.ts");
  let reports: typeof import("./reports.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let nummer: string;
  let rechnungId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    mahnwesen = await import("../rechnungen/dunning.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
    liste = await import("./offene-posten-liste.ts");
    reports = await import("./reports.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate dunnings, write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines,
      journal_entries, document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, dunning)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03',
              '{"baseRate": 127, "fees": {"1": 0, "2": 500, "3": 1000}, "deadlineDays": 10}'::jsonb)`;
    const kontakt = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const entwurf = await rechnungen.createDraft(actor, {
      contactId: kontakt.id,
      issueDate: "2025-11-03",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
    });
    const rechnung = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    nummer = rechnung.number!;
    rechnungId = rechnung.id;
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          umsatz("20.12.25", "Nordwerk Software GmbH", "Abschlag", "500,00"),
          umsatz("15.01.26", "Nordwerk Software GmbH", "Abschlag zwei", "300,00"),
          umsatz("02.02.26", "Hafenwerft Druck GmbH", "Teilzahlung", "-100,00"),
        ]),
        filename: "umsaetze.csv",
      },
      null,
    );
    for (const { id, amount } of await sql<{ id: string; amount: number }[]>`select id, amount from bank_transactions where amount > 0`) {
      await bank.allocate(actor, { kind: "invoice", transactionId: id, invoiceId: rechnungId, amount });
    }
  }, 60_000);

  it("zeigt Zahlungen, Mahnstufe und Rest zum heutigen Stand; die Summe ist die der Auswertungen", async () => {
    await mahnwesen.createDunning(
      actor,
      { invoiceId: rechnungId, level: 1, dueDate: "2026-02-20", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
      "2026-02-05",
    );
    const heute = await liste.offenePosten("kunden", undefined, "2026-03-01");
    expect(heute.posten).toEqual([
      expect.objectContaining({
        number: nummer,
        partnerNummer: "10001",
        gross: 119_000,
        gezahlt: 80_000,
        letzteZahlung: "2026-01-15",
        open: 39_000,
        mahnstufe: 1,
        zahlungen: [
          expect.objectContaining({ datum: "2025-12-20", betrag: 50_000, art: "bank", text: "Nordwerk Software GmbH" }),
          expect.objectContaining({ datum: "2026-01-15", betrag: 30_000, art: "bank" }),
        ],
      }),
    ]);
    const uebersicht = await reports.openPositions("2026-03-01");
    expect(heute.posten.reduce((s, p) => s + p.open, 0)).toBe(uebersicht.receivablesTotal);
  });

  it("zählt zum 31.12. weder spätere Zahlungen noch spätere Mahnungen; aufgehobene Zahlungen fallen weg", async () => {
    await mahnwesen.createDunning(
      actor,
      { invoiceId: rechnungId, level: 1, dueDate: "2026-02-20", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
      "2026-02-05",
    );
    const stand = await liste.offenePosten("kunden", "2025-12-31", "2026-03-01");
    expect(stand.stand).toBe("2025-12-31");
    expect(stand.posten).toEqual([expect.objectContaining({ gezahlt: 50_000, letzteZahlung: "2025-12-20", open: 69_000, mahnstufe: null, daysOverdue: 44 })]);

    const [zweite] = await sql<{ id: string }[]>`select id from allocations where amount = 30000`;
    await bank.reverseAllocation(actor, zweite!.id);
    const danach = await liste.offenePosten("kunden", undefined, "2026-03-01");
    expect(danach.posten[0]).toMatchObject({ gezahlt: 50_000, open: 69_000 });
    expect(danach.posten[0]!.zahlungen).toHaveLength(1);
  });

  it("weist eine Ausbuchung als eigene Zeile aus, nicht als gezahltes Geld", async () => {
    await bank.writeOff(actor, bank.writeOffSchema.parse({ kind: "forderungsausfall", invoiceId: rechnungId, date: "2026-02-10", amount: 9_000 }));
    const [posten] = (await liste.offenePosten("kunden", undefined, "2026-03-01")).posten;
    expect(posten).toMatchObject({ gezahlt: 80_000, letzteZahlung: "2026-01-15", open: 30_000 });
    expect(posten!.zahlungen.at(-1)).toMatchObject({ art: "forderungsausfall", betrag: 9_000, datum: "2026-02-10" });
  });

  it("führt Lieferantenbelege mit Teilzahlung und schreibt CSV und PDF mit denselben Beträgen", async () => {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7]), filename: "beleg.jpg" });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Hafenwerft Druck GmbH",
        supplierUstId: "",
        invoiceNumber: "B-7",
        documentDate: "2026-01-10",
        dueDate: null,
        category: "software",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: 25_000, tax: 4_750 }],
      }),
    );
    await documents.bookDocument(actor, id);
    const [zahlung] = await sql<{ id: string }[]>`select id from bank_transactions where amount = -10000`;
    await bank.allocate(actor, { kind: "document", transactionId: zahlung!.id, documentId: id, amount: -10_000 });

    const daten = await liste.offenePosten("lieferanten", undefined, "2026-03-01");
    expect(daten.posten).toEqual([
      expect.objectContaining({ number: "B-7", gross: 29_750, gezahlt: 10_000, open: 19_750, letzteZahlung: "2026-02-02", mahnstufe: null }),
    ]);

    const csv = await liste.offenePostenDatei("csv", { art: "lieferanten", zahlungen: "ja" }, "2026-03-01");
    expect(csv.filename).toBe("Offene-Posten-Lieferanten-2026-03-01-Testfirma.csv");
    expect(csv.csv).toContain("Bank · Hafenwerft Druck GmbH;;;;;100,00;02.02.2026;;");
    expect(csv.csv).toContain("Gesamt;;;;297,50;100,00;;197,50;");
    const pdf = await liste.offenePostenDatei("pdf", { art: "kunden", stand: "2025-12-31" }, "2026-03-01");
    expect(new TextDecoder("latin1").decode(pdf.pdf!.subarray(0, 5))).toBe("%PDF-");
  });

  it("zählt später bar oder privat bezahlte Belege als gezahltes Geld, auch im Export der Eingangsbelege", async () => {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 8]), filename: "beleg.jpg" });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Papier Kern",
        supplierUstId: "",
        invoiceNumber: "B-8",
        documentDate: "2026-01-10",
        dueDate: null,
        category: "software",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await documents.bookDocument(actor, id);
    await bank.createCashEntry(actor, { kind: "einlage", date: "2026-01-11", amount: 5_000 }, "2026-03-01");
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "kasse", date: "2026-01-20", amount: 1_900 }, "2026-03-01");
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "privat", date: "2026-02-05", amount: 4_000 }, "2026-03-01");

    const [heute] = (await liste.offenePosten("lieferanten", undefined, "2026-03-01")).posten;
    expect(heute).toMatchObject({ gross: 11_900, gezahlt: 5_900, open: 6_000, letzteZahlung: "2026-02-05" });
    expect(heute!.zahlungen.map((z) => [z.art, z.betrag])).toEqual([
      ["bar", 1_900],
      ["privat", 4_000],
    ]);
    expect((await liste.offenePosten("lieferanten", "2026-01-31", "2026-03-01")).posten).toMatchObject([{ gezahlt: 1_900, open: 10_000 }]);

    const { belegeCsv } = await import("../archiv/zeitraum-listen.ts");
    const csv = await belegeCsv({ von: "2026-02-01", bis: "2026-02-28" }, "zahlung");
    expect(csv).toContain("Kasse, Privat;59,00;40,00;2026-02-05;60,00");
  });

  it("führt eine Rechnung nach dem Zusammenführen unter dem bleibenden Kontakt", async () => {
    const { kontakteZusammenfuehren } = await import("../stammdaten/index.ts");
    const [alt] = await sql<{ id: string }[]>`select contact_id as id from invoices where id = ${rechnungId}`;
    const bleibt = await contacts.createContact(actor, {
      ...{ kundennummer: "10002", name: "Nordwerk GmbH", strasse: "Hafenstraße 5", plz: "20457", ort: "Hamburg", land: "DE" },
      ...{ email: "", ustId: "", iban: "", leitwegId: "", defaultFormat: null },
    });
    await kontakteZusammenfuehren(actor, { ziel: bleibt.id, quelle: alt!.id });
    const { posten } = await liste.offenePosten("kunden", undefined, "2026-03-01");
    expect(posten).toEqual([expect.objectContaining({ number: nummer, contactId: bleibt.id, partnerNummer: "10002" })]);
  });
});
