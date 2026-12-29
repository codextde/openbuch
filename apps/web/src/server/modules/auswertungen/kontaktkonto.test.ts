import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

const KOPF = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;

/* Kundenkonto, Lieferantenkonto und Kennzahlen (docs/kontakte.md). Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Konto eines Kontakts (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let bank: typeof import("../bank/index.ts");
  let belege: typeof import("../belege/index.ts");
  let konten: typeof import("./index.ts");
  let kontakte: typeof import("../stammdaten/index.ts");
  const actor = "test-user";
  const heute = "2026-10-20";
  const jahr = { von: "2026-01-01", bis: "2026-12-31" };
  let kunde: string;

  const anlegen = async (name: string, extra: Record<string, unknown> = {}) =>
    (
      await kontakte.createContact(actor, {
        kundennummer: "",
        name,
        strasse: "Hafenweg 3",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
        ...extra,
      })
    ).id;

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../rechnungen/index.ts");
    bank = await import("../bank/index.ts");
    belege = await import("../belege/index.ts");
    kontakte = await import("../stammdaten/index.ts");
    konten = await import("./index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate allocations, write_offs, bank_transactions, bank_imports, bank_accounts, document_cancellations, document_settlements, documents,
      document_amounts, document_splits, order_confirmations, order_confirmation_number_counters, quote_choices, quote_lines, quotes, quote_number_counters,
      journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000')`;
    kunde = await anlegen("Nordwerk GmbH", { kundennummer: "K-1" });
  });

  const zeile = (unitPrice: number, quantity = 1000) => ({ description: "Beratung", quantity, unit: "Std." as const, unitPrice, taxRate: 1900 as const });
  const festschreiben = async (entwurf: { id: string }) => (await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand)).id;
  const rechnung = async (netto: number, issueDate: string) =>
    festschreiben(
      await rechnungen.createDraft(actor, {
        contactId: kunde,
        issueDate,
        serviceFrom: issueDate,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        lines: [zeile(netto)],
      }),
    );

  /** Ein Umsatz über den Kontoauszug, wie er sonst auch hereinkommt */
  async function umsatz(datum: string, betrag: number): Promise<string> {
    const zweck = crypto.randomUUID();
    const [jahr, monat, tag] = datum.split("-") as [string, string, string];
    const spalten = [
      `${tag}.${monat}.${jahr.slice(2)}`,
      `${tag}.${monat}.${jahr.slice(2)}`,
      "Gebucht",
      "Nordwerk",
      "Testfirma",
      zweck,
      betrag > 0 ? "Eingang" : "Ausgang",
    ];
    const zeile = [...spalten, "DE02100100100006820101", (betrag / 100).toFixed(2).replace(".", ","), "", "", ""].map((wert) => `"${wert}"`).join(";");
    const csv = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${KOPF}\n${zeile}\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `${zweck}.csv` }, null);
    const [tx] = await sql`select id from bank_transactions where purpose = ${zweck}`;
    return tx!.id;
  }
  const zahle = async (invoiceId: string, amount: number, datum: string) =>
    bank.allocate(actor, { kind: "invoice", transactionId: await umsatz(datum, amount), invoiceId, amount });

  const konto = async (seite: "kunde" | "lieferant", id = kunde, zeitraum = jahr) => (await konten.kontaktkonto(id, seite, zeitraum, heute))!;
  const kurz = ({ konto: { zeilen } }: Awaited<ReturnType<typeof konto>>) => zeilen.map((z) => [z.datum, z.text, z.betrag, z.saldo]);
  /** Der Saldo ist die Summe der offenen Posten, wie die Rechnungsliste sie führt */
  const offeneRechnungen = async () => (await rechnungen.listInvoicesOfContact(heute, kunde)).reduce((s, r) => s + r.open, 0);

  it("führt Rechnungen, Zahlungen und Skonto mit laufendem Saldo; das Ende ist die Summe der offenen Posten", async () => {
    const alt = await rechnung(10_000, "2025-12-10");
    const neu = await rechnung(100_000, "2026-02-01");
    await rechnung(50_000, "2026-10-01");
    await zahle(alt, 11_900, "2026-01-05");
    await zahle(neu, 116_620, "2026-02-10");
    await bank.writeOff(actor, { kind: "skonto", invoiceId: neu, date: "2026-02-10" });
    const auszug = await konto("kunde");
    expect(auszug.konto.anfang).toBe(11_900);
    expect(kurz(auszug)).toEqual([
      ["2026-01-05", "Zahlung", -11_900, 0],
      ["2026-02-01", "Rechnung", 119_000, 119_000],
      ["2026-02-10", "Skonto gewährt", -2_380, 116_620],
      ["2026-02-10", "Zahlung", -116_620, 0],
      ["2026-10-01", "Rechnung", 59_500, 59_500],
    ]);
    expect(auszug.konto.ende).toBe(await offeneRechnungen());
    expect(auszug.offen.map((o) => [o.datum, o.offen])).toEqual([["2026-10-01", 59_500]]);
    expect((await konto("kunde", kunde, { von: "2025-01-01", bis: "2025-12-31" })).konto.ende).toBe(11_900);
  });

  it("hebt eine bezahlte und stornierte Rechnung bis zur Erstattung als Guthaben auf", async () => {
    const id = await rechnung(100_000, "2026-03-01");
    await zahle(id, 119_000, "2026-03-05");
    const storno = await rechnungen.cancelInvoice(actor, id, "2026-04-01");
    const auszug = await konto("kunde");
    expect(kurz(auszug).map(([, text]) => text)).toEqual(["Rechnung", "Zahlung", "Stornorechnung"]);
    expect(auszug.konto.ende).toBe(-119_000);
    expect(auszug.konto.ende).toBe(await offeneRechnungen());
    expect(auszug.offen).toHaveLength(1);
    await zahle(storno.id, -119_000, "2026-04-10");
    expect((await konto("kunde")).konto.ende).toBe(0);
    expect((await konto("kunde")).offen).toEqual([]);
  });

  it("zeigt eine aufgehobene Zahlung nur, wenn sie an einem anderen Tag aufgehoben ist", async () => {
    const id = await rechnung(100_000, "2026-03-01");
    await zahle(id, 119_000, "2026-03-05");
    const [zuordnung] = await sql`select id from allocations`;
    await bank.reverseAllocation(actor, zuordnung!.id, "2026-03-09");
    const auszug = await konto("kunde");
    expect(auszug.konto.ende).toBe(119_000);
    expect(auszug.konto.ende).toBe(await offeneRechnungen());
  });

  async function beleg(lieferant: string, netto: number, payment: "bank" | "privat", datum: string) {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, netto % 251, datum.charCodeAt(9), payment.length]);
    const { id } = await belege.uploadDocument(actor, { bytes, filename: `${datum}-${netto}.jpg` });
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Papier Kern",
        supplierUstId: "",
        supplierContactId: lieferant,
        invoiceNumber: `R-${netto}`,
        documentDate: datum,
        dueDate: null,
        category: "software",
        payment,
        note: "",
        amounts: [{ taxRate: 1900, net: netto, tax: Math.round(netto * 0.19) }],
      }),
    );
    await belege.bookDocument(actor, id);
    return id;
  }

  it("führt Belege eines Lieferanten im Haben und privat bezahlte als ausgeglichen", async () => {
    const lieferant = await anlegen("Papier Kern", { isCustomer: false, isSupplier: true });
    const offen = await beleg(lieferant, 10_000, "bank", "2026-05-02");
    await beleg(lieferant, 2_000, "privat", "2026-05-03");
    const teil = await umsatz("2026-05-20", -5_000);
    await bank.allocate(actor, { kind: "document", transactionId: teil, documentId: offen, amount: -5_000 });
    const auszug = (await konten.kontaktkonto(lieferant, null, jahr, heute))!;
    expect(auszug.seite).toBe("lieferant");
    expect(kurz(auszug)).toEqual([
      ["2026-05-02", "Rechnung", -11_900, -11_900],
      ["2026-05-03", "Rechnung", -2_380, -14_280],
      ["2026-05-03", "Privat bezahlt", 2_380, -11_900],
      ["2026-05-20", "Zahlung", 5_000, -6_900],
    ]);
    expect(auszug.offen).toMatchObject([{ beleg: "R-10000", offen: -6_900 }]);
    expect((await konten.kontaktKennzahlen(lieferant, heute)).ausgaben).toEqual({ jahr: 2026, aktuell: 12_000, vorjahr: 0 });
  });

  it("führt später bar oder privat bezahlte Belege mit ihrer Zahlung", async () => {
    const lieferant = await anlegen("Papier Kern", { isCustomer: false, isSupplier: true });
    const id = await beleg(lieferant, 10_000, "bank", "2026-05-02");
    await bank.createCashEntry(actor, { kind: "einlage", date: "2026-05-01", amount: 5_000 }, heute);
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "kasse", date: "2026-05-10", amount: 1_900 }, heute);
    await bank.erfasseBelegzahlung(actor, { documentId: id, weg: "privat", date: "2026-05-11", amount: 4_000 }, heute);
    const auszug = (await konten.kontaktkonto(lieferant, null, jahr, heute))!;
    expect(kurz(auszug)).toEqual([
      ["2026-05-02", "Rechnung", -11_900, -11_900],
      ["2026-05-10", "Barzahlung", 1_900, -10_000],
      ["2026-05-11", "Privat bezahlt", 4_000, -6_000],
    ]);
    expect(auszug.offen).toMatchObject([{ beleg: "R-10000", offen: -6_000 }]);
  });

  async function angebot(netto: number, extra: Record<string, unknown> = {}) {
    const entwurf = await rechnungen.createQuoteDraft(actor, {
      contactId: kunde,
      issueDate: "2026-09-01",
      validUntil: "2026-12-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines: [zeile(netto, 10_000)],
      ...extra,
    } as never);
    const { id } = await rechnungen.finalizeQuote(actor, entwurf.id);
    await rechnungen.setQuoteDecision(actor, id, "angenommen");
    await sql`update quotes set decided_at = '2026-09-01T10:00:00+02:00' where id = ${id}`;
    return id;
  }

  it("rechnet Umsatz, Offenes, Aufträge ohne Rechnung und Zahlungsdauer", async () => {
    await rechnung(20_000, "2025-05-01");
    const bezahlt = await rechnung(100_000, "2026-02-01");
    await zahle(bezahlt, 119_000, "2026-02-11");
    // Ein Angebot über 100,00 € ohne Bestätigung, eins über 200,00 € mit Bestätigung und Teilrechnung über 6 von 10 Stunden
    await angebot(1_000);
    const mitBestaetigung = await angebot(2_000);
    const eingabe = rechnungen.orderConfirmationInputSchema.parse({ quoteId: mitBestaetigung, issueDate: "2026-09-10" });
    const { confirmation } = await rechnungen.createOrderConfirmation(actor, eingabe, heute, { id: crypto.randomUUID() });
    await festschreiben(await rechnungen.confirmationToInvoice(actor, confirmation.id, "2026-10-19", { quantities: [{ position: 1, quantity: 6_000 }] }));
    const zahlen = await konten.kontaktKennzahlen(kunde, heute);
    expect(zahlen.umsatz).toEqual({ jahr: 2026, aktuell: 112_000, vorjahr: 20_000 });
    expect(zahlen.offen).toEqual({ betrag: 23_800 + 14_280, ueberfaellig: 23_800, anzahlUeberfaellig: 1 });
    expect(zahlen.auftraege).toEqual({ offen: 10_000 + 8_000, auftraege: 2, andereWaehrung: 0 });
    expect(zahlen.dauer).toMatchObject({ anzahl: 1, durchschnittBisZahlung: 10 });
  });

  it("schreibt Auszug und Saldenbestätigung; die Bestätigung gilt höchstens für heute", async () => {
    await rechnung(100_000, "2026-02-01");
    const csv = await konten.kontoDatei(kunde, "kunde", jahr, "csv", heute);
    expect(csv?.art === "csv" && csv.csv).toContain("2026-02-01;Rechnung;");
    expect(csv?.art === "csv" && csv.csv).toContain("2026-12-31;Endsaldo;;1190,00;0,00;1190,00");
    const pdf = await konten.kontoDatei(kunde, "kunde", jahr, "pdf", heute);
    expect(pdf?.filename).toBe("Kundenkonto-2026-Nordwerk-GmbH.pdf");
    const bestaetigung = await konten.kontoDatei(kunde, "kunde", jahr, "saldenbestaetigung", heute);
    expect(bestaetigung?.filename).toBe("Saldenbestaetigung-2026-10-20-Nordwerk-GmbH.pdf");
    expect(await konten.kontoDatei(crypto.randomUUID(), "kunde", jahr, "csv", heute)).toBeNull();
  });
});
