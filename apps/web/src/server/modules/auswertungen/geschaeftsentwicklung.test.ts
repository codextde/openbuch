import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EntwicklungAnsicht } from "../../../lib/geschaeftsentwicklung.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

const kopf = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
const umsatz = (tag: string, zweck: string, betrag: string) =>
  [tag, tag, "Gebucht", "Nordwerk", "Nordwerk", zweck, betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""].map((c) => `"${c}"`).join(";");
const dkbCsv = (zeilen: string[]) =>
  new TextEncoder().encode(
    `\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 01.07.2026:";"10.000,00 €"\n""\n${[kopf, ...zeilen].join("\n")}\n`,
  );

/** Kalendermonate mit einem Betrag: { 3: 100_000 } heißt nur März */
const monate = (werte: number[]) => Object.fromEntries(werte.flatMap((wert, i) => (wert === 0 ? [] : [[i + 1, wert]])));

describe.skipIf(!testDatabaseUrl)("Geschäftsentwicklung der Übersicht (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let storno: typeof import("../belege/cancellation.ts");
  let entwicklung: typeof import("./geschaeftsentwicklung.ts");
  let bwa: typeof import("./bwa.ts");
  const actor = "test-user";
  const HEUTE = "2026-07-15";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
    storno = await import("../belege/cancellation.ts");
    entwicklung = await import("./geschaeftsentwicklung.ts");
    bwa = await import("./bwa.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
  });

  /** Rechnung im März über Leistungen im Februar, bezahlt im Mai; Beleg im April für Juni, bezahlt im Juni */
  async function daten(rechtsform: "einzelunternehmen" | "gmbh", kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen}, ${rechtsform})`;
    const kontakt = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk",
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
      issueDate: "2026-03-05",
      serviceFrom: "2026-02-01",
      serviceTo: "2026-02-28",
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
    });
    const rechnung = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const { id: belegId } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]), filename: "beleg.jpg" });
    await documents.updateDocument(
      actor,
      belegId,
      mitKontierung({
        supplierName: "Hafenwerft",
        supplierUstId: "",
        invoiceNumber: "B-1",
        documentDate: "2026-04-10",
        dueDate: null,
        category: "software",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: 20_000, tax: 3_800 }],
      }),
    );
    await documents.bookDocument(actor, belegId);
    await bank.importStatement(
      actor,
      { bytes: dkbCsv([umsatz("04.05.26", "Rechnung", "1.190,00"), umsatz("08.06.26", "Beleg", "-238,00")]), filename: "u.csv" },
      null,
    );
    const [ein] = await sql<{ id: string }[]>`select id from bank_transactions where amount > 0`;
    const [aus] = await sql<{ id: string }[]>`select id from bank_transactions where amount < 0`;
    await bank.allocate(actor, { kind: "invoice", transactionId: ein!.id, invoiceId: rechnung.id, amount: 119_000 });
    await bank.allocate(actor, { kind: "document", transactionId: aus!.id, documentId: belegId, amount: -23_800 });
    return { belegId };
  }

  const zahlen = async (ansicht: EntwicklungAnsicht, versatz: 0 | 1 = 0) => {
    const { einnahmen, ausgaben } = await entwicklung.geschaeftsentwicklung(ansicht, versatz, HEUTE);
    return { ein: monate(einnahmen), aus: monate(ausgaben) };
  };

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      it(`Einzelunternehmen: jede Ansicht zählt am richtigen Tag, netto oder brutto (${kontenrahmen}, ${versteuerung})`, async () => {
        await daten("einzelunternehmen", kontenrahmen, versteuerung);
        expect(await zahlen("bwa")).toEqual({ ein: { 5: 119_000 }, aus: { 6: 23_800 } });
        expect(await zahlen("zahlung-netto")).toEqual({ ein: { 5: 100_000 }, aus: { 6: 20_000 } });
        expect(await zahlen("beleg-netto")).toEqual({ ein: { 3: 100_000 }, aus: { 4: 20_000 } });
        expect(await zahlen("beleg-brutto")).toEqual({ ein: { 3: 119_000 }, aus: { 4: 23_800 } });
        expect(await zahlen("leistung-netto")).toEqual({ ein: { 2: 100_000 }, aus: { 4: 20_000 } });
        expect(await zahlen("leistung-brutto")).toEqual({ ein: { 2: 119_000 }, aus: { 4: 23_800 } });
        expect(await zahlen("beleg-netto", 1)).toEqual({ ein: {}, aus: {} });
      });
    }
  }

  it("GmbH: die Vorgabe zählt am Buchungstag ohne Umsatzsteuer und trifft das Ergebnis der BWA", async () => {
    await daten("gmbh", "SKR04", "soll");
    const { einnahmen, ausgaben, form, bis } = await entwicklung.geschaeftsentwicklung("bwa", 0, HEUTE);
    expect({ form, bis }).toEqual({ form: "form01", bis: HEUTE });
    const summe = (werte: number[]) => werte.reduce((s, wert) => s + wert, 0);
    expect([summe(einnahmen), summe(ausgaben)]).toEqual([100_000, 20_000]);
    const bericht = await bwa.bwaBericht({ von: "2026-01-01", bis: "2026-07-31" }, "keiner");
    expect(summe(einnahmen) - summe(ausgaben)).toBe(bericht.zeilen.find((z) => z.key === "vorlaeufigesErgebnis")!.betrag);
  });

  it("ein stornierter Beleg hebt sich im selben Monat auf", async () => {
    const { belegId } = await daten("einzelunternehmen", "SKR03", "ist");
    const [zuordnung] = await sql<{ id: string }[]>`select id from allocations where document_id = ${belegId}`;
    await bank.reverseAllocation(actor, zuordnung!.id);
    await storno.cancelDocument(actor, belegId, { reason: "Falscher Beleg", allocationIds: [] }, HEUTE);
    const { aus } = await zahlen("beleg-netto");
    expect(Object.values(aus).reduce((s, wert) => s + wert, 0)).toBe(0);
  });
});
