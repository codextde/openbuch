import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { DauerbelegInput } from "../dauerbelege.ts";
import type { DauereinnahmeInput } from "./dauereinnahmen.ts";

/*
 * Dauerbelege gleich buchen, als Entwurf und mit Eigenbeleg, aus einem vorhandenen Beleg, und wiederkehrende Einnahmen
 * (BE-133, BE-134, BE-138, BE-139, BE-143). Namen, Beträge und IBANs sind erfunden.
 */

const KONTO = "DE89370400440532013000";
const LIEFERANT = "DE75512108001245126199";

describe.skipIf(!testDatabaseUrl)("Wiederkehrende Belege und Einnahmen (Postgres)", () => {
  let sql: postgres.Sql;
  let belege: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let contacts: typeof import("../../stammdaten/contacts.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    contacts = await import("../../stammdaten/contacts.ts");
    auswertungen = await import("../../auswertungen/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "soll") {
    await leeren(sql)`truncate openbuch_dauereinnahme_termine, openbuch_dauereinnahmen, document_cancellations, write_offs, vat_returns, allocations,
      bank_transactions, bank_imports, bank_accounts, cash_entries, journal_lines, journal_entries, document_splits, document_amounts, documents,
      recurring_documents, invoice_lines, invoices, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${KONTO}, ${versteuerung}, ${kontenrahmen})`;
  }
  beforeEach(() => reset());

  const kontakt = async (rolle: "lieferant" | "kunde") =>
    (
      await contacts.createContact(actor, {
        ...{ kundennummer: "", name: rolle === "kunde" ? "Mieterin Muster" : "Tarifwerk GmbH", strasse: "Teststraße 2", plz: "93047", ort: "Regensburg" },
        ...{ land: "DE", email: "", ustId: "", iban: rolle === "kunde" ? "" : LIEFERANT, leitwegId: "", defaultFormat: null },
        ...{ isCustomer: rolle === "kunde", isSupplier: rolle === "lieferant" },
      })
    ).id;

  const software = (felder: Partial<DauerbelegInput> = {}): DauerbelegInput => ({
    ...{ name: "Software", supplierName: "Tarifwerk GmbH", supplierUstId: "", supplierContactId: null, reference: "", payment: "bank" },
    amounts: [{ taxRate: 1900, net: 41_18, tax: 7_82, category: "software" }],
    ...{ taxShown: true, note: "", recurrence: "P1M", nextDate: "2026-06-12", endDate: null, dueDays: 0 },
    ...felder,
  });
  const vertrag = { bytes: new TextEncoder().encode("%PDF-1.4\n% Vertrag\n%%EOF\n"), filename: "vertrag.pdf" };
  const ausVorlage = (id: string) =>
    sql<{ id: string; tag: string; status: string; gross: number }[]>`select id, document_date::text as tag, status, gross from documents
      where recurring_document_id = ${id} order by document_date`;
  const stand = async (id: string) => (await belege.getDauerbeleg(id))!.vorlage;

  async function abbuchung(betrag: string, tag: string) {
    const csv =
      `"Girokonto";"${KONTO}"\n""\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"${tag}";"${tag}";"Gebucht";"Testfirma";"TWS";"Monatsabo";"Ausgang";"${LIEFERANT}";"${betrag}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: "konto.csv" }, null);
    return (await sql<{ id: string }[]>`select id from bank_transactions order by booking_date desc limit 1`)[0]!.id;
  }

  it.each([
    ["SKR03", "4964", "1576"],
    ["SKR04", "6837", "1406"],
  ] as const)("%s: gleich gebucht steht der Beleg im Bankabgleich, jeder Termin einmal", async (kontenrahmen, aufwand, vorsteuer) => {
    await reset(kontenrahmen);
    const { id } = await belege.createDauerbeleg(actor, software(), vertrag);
    await belege.setzeGleichBuchen(actor, id, true);
    expect(await belege.runDueDauerbelege("2026-07-20")).toEqual({ created: 2, errors: [] });
    expect(await belege.runDueDauerbelege("2026-07-20")).toEqual({ created: 0, errors: [] });
    expect((await ausVorlage(id)).map((b) => [b.tag, b.status])).toEqual([
      ["2026-06-12", "gebucht"],
      ["2026-07-12", "gebucht"],
    ]);
    expect(await sql`select account, sum(debit)::int as soll from journal_lines where debit > 0 group by account order by account`).toEqual(
      [
        { account: vorsteuer, soll: 15_64 },
        { account: aufwand, soll: 82_36 },
      ].sort((a, b) => a.account.localeCompare(b.account)),
    );
    expect(await bank.transferCandidates()).toHaveLength(2);
    expect((await stand(id)).lastError).toBeNull();
  });

  it("anders abgebucht, noch offen am Umsatz: Der nächste Beleg wartet, bis der Betrag stimmt", async () => {
    const { id } = await belege.createDauerbeleg(actor, software({ supplierContactId: await kontakt("lieferant") }), vertrag);
    await belege.setzeGleichBuchen(actor, id, true);
    await belege.runDueDauerbelege("2026-06-12");
    await abbuchung("-59,00", "15.06.26");
    await belege.runDueDauerbelege("2026-07-12");
    expect((await ausVorlage(id)).map((b) => b.status)).toEqual(["gebucht", "neu"]);
    expect((await stand(id)).lastError).toBe(
      "Der Beleg vom 12.07.2026 ist nicht gebucht: Am 15.06.2026 wurden 59,00\u00a0€ abgebucht, hier stehen 49,00\u00a0€. Pass den Betrag an und buche den Beleg.",
    );

    await belege.updateDauerbeleg(
      actor,
      id,
      software({ nextDate: "2026-08-12", amounts: [{ taxRate: 1900, net: 49_58, tax: 9_42, category: "software" }] }),
      null,
    );
    await belege.runDueDauerbelege("2026-08-12");
    expect((await ausVorlage(id)).map((b) => [b.status, b.gross])).toEqual([
      ["gebucht", 49_00],
      ["neu", 49_00],
      ["gebucht", 59_00],
    ]);
  });

  it("zugeordnete Abbuchung: ein Rest am Umsatz hält an, genau bezahlt läuft es weiter", async () => {
    const { id } = await belege.createDauerbeleg(actor, software({ supplierContactId: await kontakt("lieferant") }), vertrag);
    await belege.setzeGleichBuchen(actor, id, true);
    await belege.runDueDauerbelege("2026-06-12");
    const [erster] = await ausVorlage(id);
    await bank.allocate(actor, { kind: "document", transactionId: await abbuchung("-49,00", "12.06.26"), documentId: erster!.id, amount: -49_00 });
    await belege.runDueDauerbelege("2026-07-12");
    const [, zweiter] = await ausVorlage(id);
    expect(zweiter!.status).toBe("gebucht");
    await bank.allocate(actor, { kind: "document", transactionId: await abbuchung("-52,00", "13.07.26"), documentId: zweiter!.id, amount: -49_00 });
    await belege.runDueDauerbelege("2026-08-12");
    expect((await ausVorlage(id)).map((b) => b.status)).toEqual(["gebucht", "gebucht", "neu"]);
    expect((await stand(id)).lastError).toContain("52,00");
  });

  it("geht das Buchen nicht, bleibt der Beleg mit dem Grund liegen", async () => {
    const { id } = await belege.createDauerbeleg(actor, software({ payment: "kasse" }), vertrag);
    await belege.setzeGleichBuchen(actor, id, true);
    expect(await belege.runDueDauerbelege("2026-06-12")).toEqual({ created: 1, errors: [] });
    expect((await ausVorlage(id)).map((b) => b.status)).toEqual(["neu"]);
    expect((await stand(id)).lastError).toMatch(/^Der Beleg vom 12\.06\.2026 ist nicht gebucht: .+/);
    expect(await sql`select 1 from journal_entries`).toHaveLength(0);
  });

  it("Entwurf ohne Dokument entsteht angehalten; ein Eigenbeleg startet ihn, aber nie mit Vorsteuer", async () => {
    const ohneSteuer = software({ taxShown: false, amounts: [{ taxRate: 0, net: 49_00, tax: 0, category: "miete" }] });
    const id = await belege.dauerbelegOhneUpload(actor, "Daniela Beispiel", ohneSteuer, { herkunft: { art: "spaeter" }, gleichBuchen: true });
    expect(await stand(id)).toMatchObject({ status: "pausiert", sha256: null });
    expect(await belege.buchtGleich(id)).toBe(true);
    expect(await belege.runDueDauerbelege("2026-07-01")).toEqual({ created: 0, errors: [] });
    await expect(belege.setDauerbelegStatus(actor, id, "fortsetzen", "2026-07-01")).rejects.toThrow("hoch");

    await belege.eigenbelegErgaenzen(actor, "Daniela Beispiel", id);
    await belege.setDauerbelegStatus(actor, id, "fortsetzen", "2026-07-01");
    expect(await stand(id)).toMatchObject({ status: "aktiv", nextDate: "2026-07-12", filename: "Eigenbeleg Dauerbeleg Software.pdf" });
    // Der Name der Datei zählt nicht, auch nicht nach dem Umbenennen oder einem neuen Upload
    await sql`update recurring_documents set filename = 'rechnung.pdf' where id = ${id}`;
    await expect(belege.updateDauerbeleg(actor, id, software(), null)).rejects.toThrow("Vorsteuerabzug");
    const { loadFile } = await import("../../../storage.ts");
    const bytes = new Uint8Array(await loadFile((await stand(id)).sha256!));
    await expect(belege.createDauerbeleg(actor, software(), { bytes, filename: "vertrag.pdf" })).rejects.toThrow("Vorsteuerabzug");
    await expect(belege.dauerbelegOhneUpload(actor, "D", software(), { herkunft: { art: "eigenbeleg" }, gleichBuchen: false })).rejects.toThrow(
      "Vorsteuerabzug",
    );
  });

  it("ein Eigenbeleg zieht auch als einzelner Beleg nie Vorsteuer, gleich was am Entwurf steht", async () => {
    const { id } = await belege.eigenbelegErfassen(actor, "Daniela Beispiel", {
      ...{ datum: "2026-05-04", empfaenger: "Parkhaus", wofuer: "Parken", betrag: 11_90, payment: "privat", category: "software" },
      ...{ warum: "Automat ohne Quittung", laden: null, buchen: false },
    });
    const angaben = (taxRate: 0 | 1900, net: number) =>
      ({
        ...{ supplierName: "Parkhaus", supplierUstId: "", invoiceNumber: "P-1", documentDate: "2026-05-04", dueDate: null, payment: "privat", note: "" },
        ...{ amounts: [], positions: [{ category: "software", taxRate, net, description: "" }] },
      }) as never;
    await belege.updateDocument(actor, id, angaben(1900, 10_00));
    await expect(belege.bookDocument(actor, id)).rejects.toThrow("Vorsteuerabzug");
    await belege.updateDocument(actor, id, angaben(0, 11_90));
    await belege.bookDocument(actor, id);
    expect(await sql`select 1 from journal_lines where account = '1576'`).toHaveLength(0);
    // Ein Dauerbeleg aus diesem Beleg nutzt dieselbe Datei
    await expect(belege.dauerbelegOhneUpload(actor, "D", software(), { herkunft: { art: "beleg", belegId: id }, gleichBuchen: false })).rejects.toThrow(
      "Vorsteuerabzug",
    );
  });

  it("aus einem gebuchten Beleg: Beträge, Kategorie, Intervall aus früheren Belegen, auf Wunsch dieselbe Datei", async () => {
    const beleg = async (nr: number, datum: string, net: number) => {
      const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nr, 3]), filename: `r-${nr}.jpg` });
      await belege.updateDocument(actor, id, {
        ...{ supplierName: "Reinigung Blank", supplierUstId: "", invoiceNumber: `R-${nr}`, documentDate: datum, dueDate: null, payment: "bank", note: "" },
        ...{ amounts: [], positions: [{ category: "software", taxRate: 1900, net, description: "" }] },
      } as never);
      await belege.bookDocument(actor, id);
      return id;
    };
    await beleg(1, "2026-01-15", 100_00);
    await beleg(2, "2026-04-15", 101_00);
    await beleg(3, "2026-05-02", 900_00);
    const id = await beleg(4, "2026-07-14", 100_00);
    const vorschlag = (await belege.dauerbelegAusBeleg(id, "2026-07-20"))!;
    expect(vorschlag).toMatchObject({ belegId: id, ausBelegen: 3 });
    expect(vorschlag.initial).toMatchObject({ recurrence: "P3M", nextDate: "2026-10-14", taxShown: true, supplierName: "Reinigung Blank" });
    expect(vorschlag.initial.amounts).toMatchObject([{ taxRate: 1900, net: 100_00, tax: 19_00, category: "software" }]);

    const vorlage = await belege.dauerbelegOhneUpload(actor, "D", vorschlag.initial as DauerbelegInput, {
      herkunft: { art: "beleg", belegId: id },
      gleichBuchen: false,
    });
    expect(await belege.runDueDauerbelege("2026-10-14")).toEqual({ created: 1, errors: [] });
    const dateien = await sql`select sha256 from documents where id = ${id} or recurring_document_id = ${vorlage}`;
    expect(new Set(dateien.map((d) => d.sha256)).size).toBe(1);
    // Aus dem Beleg eines Dauerbelegs wird kein zweiter
    expect(await belege.dauerbelegAusBeleg((await ausVorlage(vorlage))[0]!.id, "2026-10-20")).toBeNull();
  });

  const miete = (felder: Partial<DauereinnahmeInput> = {}): DauereinnahmeInput => ({
    ...{ kontaktId: null, wofuer: "Miete {zeitraum}", behandlung: "steuerfrei", vorschrift: "§ 4 Nr. 12 UStG", ownAccountId: null },
    ...{ betraege: [{ satz: 0, brutto: 850_00 }], recurrence: "P1M", nextDate: "2026-05-31", endDate: "2026-07-31" },
    ...felder,
  });
  const lauf = (heute: string) => belege.runDueDauereinnahmen(heute, auswertungen.kleinunternehmerStand);
  const rechnungen = () => sql`select i.number, i.issue_date::text as tag, i.gross, i.status, l.description from invoices i
    join invoice_lines l on l.invoice_id = i.id order by i.issue_date`;

  it.each(["SKR03", "SKR04"] as const)("%s: Miete als wiederkehrende Einnahme, je Termin eine gebuchte Forderung bis zum Ende", async (kontenrahmen) => {
    await reset(kontenrahmen);
    const kontaktId = await kontakt("kunde");
    const id = await belege.dauereinnahmeSpeichern(actor, null, miete({ kontaktId }));
    expect(await lauf("2026-06-30")).toEqual({ created: 2, errors: [] });
    expect(await lauf("2026-06-30")).toEqual({ created: 0, errors: [] });
    expect(await rechnungen()).toMatchObject([
      { number: "EIN-2026-0001", tag: "2026-05-31", gross: 850_00, status: "final", description: "Miete Mai 2026" },
      { number: "EIN-2026-0002", tag: "2026-06-30", gross: 850_00, status: "final", description: "Miete Juni 2026" },
    ]);
    await expect(belege.dauereinnahmeAktion(actor, id, "loeschen", "2026-06-30")).rejects.toThrow("schon Einnahmen");
    // Der neue Betrag gilt ab dem nächsten Termin, der Monatsletzte bleibt
    await belege.dauereinnahmeSpeichern(actor, id, miete({ kontaktId, nextDate: "2026-07-31", betraege: [{ satz: 0, brutto: 900_00 }] }));
    expect(await lauf("2026-12-01")).toEqual({ created: 1, errors: [] });
    expect((await rechnungen()).at(-1)).toMatchObject({ tag: "2026-07-31", gross: 900_00 });
    expect(await belege.listDauereinnahmen()).toMatchObject([{ status: "beendet", anzahl: 3, kunde: "Mieterin Muster" }]);
    expect((await sql`select sum(debit - credit)::int as s from journal_lines`)[0]!.s).toBe(0);
  });

  it("ein Fehler hält die Einnahme an und bucht nichts; nach dem Pausieren geht es ab heute weiter", async () => {
    await sql`update company set steuernummer = '', ust_id = '' where id = 1`;
    const id = await belege.dauereinnahmeSpeichern(actor, null, miete({ endDate: null }));
    expect((await lauf("2026-06-30")).errors).toHaveLength(1);
    expect(await rechnungen()).toHaveLength(0);
    expect((await belege.getDauereinnahme(id))!).toMatchObject({ nextDate: "2026-05-31", lastError: expect.stringContaining("Firmendaten") });

    await sql`update company set steuernummer = '198/113/10010' where id = 1`;
    await belege.dauereinnahmeAktion(actor, id, "pausieren", "2026-07-02");
    expect(await lauf("2026-07-02")).toEqual({ created: 0, errors: [] });
    await belege.dauereinnahmeAktion(actor, id, "fortsetzen", "2026-07-02");
    expect(await belege.getDauereinnahme(id)).toMatchObject({ nextDate: "2026-07-31", lastError: null });
    await belege.dauereinnahmeAktion(actor, id, "loeschen", "2026-07-02");
    expect(await belege.listDauereinnahmen()).toEqual([]);
  });

  it("bricht ein Termin ab, entsteht er beim nächsten Lauf genau einmal", async () => {
    const id = await belege.dauereinnahmeSpeichern(actor, null, miete());
    await Promise.allSettled([lauf("2026-05-31"), lauf("2026-05-31")]);
    await lauf("2026-05-31");
    expect(await rechnungen()).toHaveLength(1);
    // Der unterlegene Lauf meldet nichts: Der Termin ist gebucht
    expect(await belege.getDauereinnahme(id)).toMatchObject({ nextDate: "2026-06-30", lastError: null });
  });
});
