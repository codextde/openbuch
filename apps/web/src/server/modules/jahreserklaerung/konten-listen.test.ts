import { strFromU8, unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

const kopf = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
const umsatz = (tag: string, name: string, zweck: string, betrag: string) =>
  [tag, tag, "Gebucht", name, name, zweck, betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""].map((c) => `"${c}"`).join(";");
const dkbCsv = (zeilen: string[]) =>
  new TextEncoder().encode(
    `\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 01.03.2026:";"10.000,00 €"\n""\n${[kopf, ...zeilen].join("\n")}\n`,
  );

describe.skipIf(!testDatabaseUrl)("Kontenplan, Salden je Kontakt, Journal und Umsätze als Datei (Postgres)", () => {
  let bank: typeof import("../bank/index.ts");
  let buchhaltung: typeof import("../buchhaltung/index.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let eigene: typeof import("../eigene-konten/index.ts");
  let plan: typeof import("./kontenplan-liste.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-03-01";
  const jahr2026 = { from: "2026-01-01", to: "2027-01-01" };

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    buchhaltung = await import("../buchhaltung/index.ts");
    auswertungen = await import("../auswertungen/index.ts");
    eigene = await import("../eigene-konten/index.ts");
    plan = await import("./kontenplan-liste.ts");
    rechnungen = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  const kontakt = (name: string, kundennummer: string) =>
    contacts.createContact(actor, {
      kundennummer,
      name,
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

  async function rechnung(contactId: string, issueDate: string, serviceTo: string, netto: number) {
    const entwurf = await rechnungen.createDraft(actor, {
      contactId,
      issueDate,
      serviceFrom: serviceTo.slice(0, 8) + "01",
      serviceTo,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: netto, taxRate: 1900 }],
    });
    return rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
  }

  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines,
      journal_entries, document_amounts, documents, invoice_lines, invoices, invoice_number_counters, own_accounts, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
  }, 60_000);

  it("führt Forderungen je Kunde über das Jahr hinaus; die Summe ist der Saldo des Sammelkontos", async () => {
    const [nordwerk, ohneBuchung] = [await kontakt("Nordwerk GmbH", "10001"), await kontakt("Zaungast GmbH", "10002")];
    const alt = await rechnung(nordwerk.id, "2025-11-03", "2025-10-31", 100_000);
    await rechnung(nordwerk.id, "2026-02-03", "2026-01-31", 10_000);
    await bank.importStatement(actor, { bytes: dkbCsv([umsatz("15.01.26", "Nordwerk GmbH", "Zahlung", "1.000,00")]), filename: "umsaetze.csv" }, null);
    const [zahlung] = await sql<{ id: string }[]>`select id from bank_transactions`;
    await bank.allocate(actor, { kind: "invoice", transactionId: zahlung!.id, invoiceId: alt.id, amount: 100_000 });

    const kunden = await auswertungen.personensalden("kunden", jahr2026, heute);
    expect(kunden).toMatchObject({ sammelkonto: "1400" });
    expect(kunden.zeilen).toEqual([
      expect.objectContaining({
        contactId: nordwerk.id,
        nummer: "10001",
        eroeffnung: 119_000,
        soll: 11_900,
        haben: 100_000,
        saldo: 30_900,
        posten: 2,
      }),
    ]);
    const februar = await auswertungen.personensalden("kunden", { from: "2026-02-01", to: "2026-03-01" }, heute);
    expect(februar.zeilen[0]).toMatchObject({ eroeffnung: 19_000, soll: 11_900, haben: 0, sollJahr: 11_900, habenJahr: 100_000, saldo: 30_900 });
    const [bestand] = await sql<{ saldo: number }[]>`select sum(debit - credit)::int as saldo from journal_lines where account = '1400'`;
    expect(kunden.zeilen.reduce((s, z) => s + z.saldo, 0)).toBe(bestand!.saldo);

    const alle = await auswertungen.personensalden("kunden", jahr2026, heute, true);
    expect(alle.zeilen.map((z) => z.contactId)).toEqual([nordwerk.id, ohneBuchung.id]);
    const csv = await auswertungen.personensaldenDatei("kunden", jahr2026, false, "csv", heute);
    expect(csv.filename).toBe("Saldenliste-Kunden-2026-Testfirma.csv");
    expect(csv.csv).toContain("10001;Nordwerk GmbH;1190,00;S;119,00;1000,00;119,00;1000,00;309,00;S");
  });

  it("führt Lieferanten mit ihrem Saldo im Haben", async () => {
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
    const { zeilen, sammelkonto } = await auswertungen.personensalden("lieferanten", jahr2026, heute);
    expect(sammelkonto).toBe("1600");
    expect(zeilen).toEqual([expect.objectContaining({ eroeffnung: 0, soll: 0, haben: 29_750, saldo: -29_750 })]);
  });

  it("führt Lieferanten ohne Kontakt je Name auf dem Beleg, mit ihren offenen Posten", async () => {
    for (const [i, supplierName, net] of [
      [1, "Bäckerei Krume", 1_000],
      [2, "bäckerei krume ", 2_000],
      [3, "Taxi Nord", 4_000],
    ] as const) {
      const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 40 + i]), filename: `b${i}.jpg` });
      await documents.updateDocument(
        actor,
        id,
        mitKontierung({
          ...{
            supplierName,
            supplierUstId: "",
            invoiceNumber: `K-${i}`,
            documentDate: "2026-01-10",
            dueDate: null,
            category: "software",
            payment: "bank",
            note: "",
          },
          amounts: [{ taxRate: 1900, net, tax: (net * 19) / 100 }],
        }),
      );
      await documents.bookDocument(actor, id);
    }
    const { zeilen } = await auswertungen.personensalden("lieferanten", jahr2026, heute);
    expect(zeilen.map((z) => [z.contactId, z.name.toLowerCase(), z.saldo, z.posten])).toEqual([
      [null, "bäckerei krume", -3_570, 2],
      [null, "taxi nord", -4_760, 1],
    ]);
  });

  it("nennt bei einem früheren Jahr das Sammelkonto des Kontenrahmens, in dem es gebucht ist", async () => {
    await rechnung((await kontakt("Nordwerk GmbH", "10001")).id, "2025-11-03", "2025-10-31", 100_000);
    await sql`update company set kontenrahmen = 'SKR04'`;
    expect(await auswertungen.personensalden("kunden", { from: "2025-01-01", to: "2026-01-01" }, heute)).toMatchObject({ sammelkonto: "1400" });
    expect(await auswertungen.personensalden("kunden", jahr2026, heute)).toMatchObject({ sammelkonto: "1200", zeilen: [{ eroeffnung: 119_000 }] });
  });

  it("sammelt den Kontenplan mit Zweck, Zeile, eigenen und bebuchten Konten", async () => {
    await rechnung((await kontakt("Nordwerk GmbH", "10001")).id, "2026-02-03", "2026-01-31", 10_000);
    await eigene.createOwnAccount(actor, { account: "4921", name: "Mobilfunk", parentCategory: "telefon" });
    const { zeilen, zeileTitel } = await plan.kontenplan(heute);
    const konto = (nr: string) => zeilen.find((z) => z.account === nr);
    expect(zeileTitel).toBe("Zeile der Anlage EÜR");
    expect(konto("8400")).toMatchObject({ bebucht: true, eigen: false, steuer: "19 %", zeile: "Umsatzsteuerpflichtige Betriebseinnahmen" });
    expect(konto("4921")).toMatchObject({ name: "Mobilfunk", eigen: true, bebucht: false, kategorie: "Telefon" });
    expect(konto("4921")!.zeile).toBe(konto("4920")!.zeile);
    expect(konto("1200")).toMatchObject({ name: "Bank", art: "bestand", zeile: null });
    expect(zeilen.every((z) => z.name !== "" && z.wofuer !== "")).toBe(true);

    const csv = await plan.kontenplanDatei("csv", { nur: "eigene" }, heute);
    expect(csv.csv?.split("\r\n").filter((z) => /^\d{4};/.test(z))).toHaveLength(1);
  });

  it("nennt in GmbH und UG statt der Zeile der EÜR den Posten in Bilanz und GuV", async () => {
    await sql`update company set rechtsform = 'gmbh'`;
    const gmbh = await plan.kontenplan(heute);
    expect(gmbh.zeilen.find((z) => z.account === "8400")!.zeile).toBe("GuV 1. Umsatzerlöse");
    expect(gmbh.zeilen.find((z) => z.account === "1400")!.zeile).toMatch(/^Aktiva B\. Umlaufvermögen oder Passiva /);
  });

  it("zeigt das Journal eines freien Zeitraums und nach Leistungsdatum, als CSV und PDF", async () => {
    const { id } = await kontakt("Nordwerk GmbH", "10001");
    await rechnung(id, "2025-11-03", "2025-10-31", 100_000);
    await rechnung(id, "2026-02-03", "2026-01-31", 10_000);
    const quartal = await buchhaltung.loadJournalZeitraum({ von: "2025-11-01", bis: "2026-01-31" });
    expect(quartal.map((b) => [b.date, b.leistung])).toEqual([["2025-11-03", "2025-10-31"]]);
    const januar = await buchhaltung.loadJournalZeitraum({ von: "2026-01-01", bis: "2026-01-31" }, "leistung");
    expect(januar.map((b) => b.date)).toEqual(["2026-02-03"]);

    const auswahl = { zeitraum: "frei", von: "2025-10-01", bis: "2026-03-31" };
    const csv = await buchhaltung.journalDatei("csv", { ...auswahl, betrag: "ab 1000" }, heute);
    expect(csv.filename).toMatch(/^Journal-.*-Testfirma\.csv$/);
    expect(csv.csv).toContain("2025-11-03;2025-10-31;Rechnung;");
    expect(csv.csv).not.toContain("2026-02-03");
    const pdf = await buchhaltung.journalDatei("pdf", auswahl, heute);
    expect(new TextDecoder("latin1").decode(pdf.pdf!.subarray(0, 5))).toBe("%PDF-");
  });

  it("nimmt leere Konten in die Saldenliste und setzt Saldenliste und Kontenblatt als PDF", async () => {
    await rechnung((await kontakt("Nordwerk GmbH", "10001")).id, "2026-02-03", "2026-01-31", 10_000);
    const rows = await buchhaltung.saldenliste(jahr2026);
    const alle = await buchhaltung.mitLeerenKonten(rows, "SKR03");
    expect(alle.length).toBeGreaterThan(100);
    expect(alle.filter((r) => r.account === "8400")).toHaveLength(1);
    expect(alle.find((r) => r.account === "4920")).toMatchObject({ name: "Telefon", saldo: 0 });
    for (const datei of [await buchhaltung.saldenlistePdf(jahr2026, { leer: true }, heute), await buchhaltung.kontenblattPdf("1400", jahr2026, heute)]) {
      expect(new TextDecoder("latin1").decode(datei.pdf.subarray(0, 5))).toBe("%PDF-");
    }
  });

  it("schreibt die gefilterten Umsätze mit Rechnungsnummer und offenem Rest als CSV und Excel", async () => {
    const offene = await rechnung((await kontakt("Nordwerk GmbH", "10001")).id, "2026-01-03", "2025-12-31", 100_000);
    const bytes = dkbCsv([umsatz("15.01.26", "Nordwerk GmbH", "Zahlung", "1.000,00"), umsatz("20.01.26", "Hafenwerft Druck GmbH", "Drucksachen", "-50,00")]);
    await bank.importStatement(actor, { bytes, filename: "umsaetze.csv" }, null);
    const [zahlung] = await sql<{ id: string }[]>`select id from bank_transactions where amount > 0`;
    await bank.allocate(actor, { kind: "invoice", transactionId: zahlung!.id, invoiceId: offene.id, amount: 60_000 });
    const konten = await bank.listAccounts();
    const csv = await bank.umsatzDatei("csv", { konten, filter: "alle", suche: { text: "", richtung: "zugang" } }, heute);
    expect(csv.csv).toContain(`2026-01-15;2026-01-15;1000,00;EUR;Nordwerk GmbH;`);
    expect(csv.csv).toContain(`;${offene.number};400,00`);
    expect(csv.csv).not.toContain("Hafenwerft");
    const excel = await bank.umsatzDatei("xlsx", { konten, filter: "offen", suche: "" }, heute);
    expect(excel.filename).toMatch(/\.xlsx$/);
    expect(strFromU8(unzipSync(excel.xlsx!)["xl/worksheets/sheet1.xml"]!)).toContain("Hafenwerft Druck GmbH");
  });
});
