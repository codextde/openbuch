import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* Empfänger statt der Anschrift am Kontakt: weitere Rechnungsanschrift und Einmalkunde. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Empfänger am Beleg (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let empfaenger: typeof import("./beleg-empfaenger.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  const actor = "test-user";
  let contactId: string;

  const kontakt = (extra: Record<string, unknown> = {}) => ({
    kundennummer: "10001",
    name: "Nordwerk GmbH",
    strasse: "Hafenweg 3",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "buchhaltung@nordwerk.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...extra,
  });
  const line = { description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice: 50_000, taxRate: 1900 as const };
  const rechnung = (extra: Record<string, unknown> = {}) => ({
    contactId,
    issueDate: "2026-10-01",
    serviceFrom: "2026-09-30",
    serviceTo: null,
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    lines: [line],
    ...extra,
  });
  const niederlassung = {
    name: "Nordwerk GmbH, Niederlassung Süd",
    strasse: "Bergstraße 9",
    plz: "80331",
    ort: "München",
    land: "DE",
    email: "sued@nordwerk.example",
  };
  const einmalkunde = { name: "Lena Fischer", strasse: "Ahornweg 2", plz: "50667", ort: "Köln", land: "DE", email: "lena@fischer.example" };

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("./index.ts");
    quotes = await import("./quotes.ts");
    empfaenger = await import("./beleg-empfaenger.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_beleg_kontakte, openbuch_beleg_empfaenger, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, openbuch_gln)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', '4012345000009')`;
    contactId = (await stammdaten.createContact(actor, kontakt())).id;
  });

  it("schreibt die andere Rechnungsanschrift fest, mit Mail und ohne den Kontakt zu ändern", async () => {
    const draft = await rechnungen.createDraft(actor, rechnung({ empfaenger: niederlassung }));
    const entwurf = (await rechnungen.getInvoice(draft.id))!;
    expect(entwurf.contact).toMatchObject({ id: contactId, name: niederlassung.name, ort: "München", email: niederlassung.email });
    const final = await rechnungen.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    expect(final.buyer).toMatchObject({
      name: niederlassung.name,
      strasse: "Bergstraße 9",
      email: niederlassung.email,
      kundennummer: "10001",
      eigenerEmpfaenger: true,
    });
    expect(final.contactId).toBe(contactId);
    expect(final.seller).toMatchObject({ gln: "4012345000009" });
    expect((await stammdaten.getContact(contactId))!.contact).toMatchObject({ name: "Nordwerk GmbH", ort: "Hamburg" });
    // Ein neuer Brief zur Rechnung geht an denselben Empfänger, nicht an den Kontakt
    const { withCurrentBuyer } = await import("./invoice-document.ts");
    const { db } = await import("../../db/index.ts");
    expect(await withCurrentBuyer(db, final.buyer!, contactId)).toMatchObject({ ort: "München" });
  });

  it("nimmt die Vorgabe des Kontakts, wenn die Eingabe keinen Empfänger nennt, und null hebt sie auf", async () => {
    await stammdaten.setLieferanschriften(actor, contactId, [
      { ...niederlassung, art: "rechnung", bezeichnung: "Süd", vorgabe: true },
      { name: "Lager", strasse: "Lagerweg 7", plz: "20457", ort: "Hamburg", land: "DE", art: "lieferung", vorgabe: true },
    ]);
    const mitVorgabe = await rechnungen.createDraft(actor, rechnung());
    expect((await rechnungen.getInvoice(mitVorgabe.id))!.contact!.name).toBe(niederlassung.name);
    const ohne = await rechnungen.createDraft(actor, rechnung({ empfaenger: null }));
    expect((await rechnungen.getInvoice(ohne.id))!.contact!.name).toBe("Nordwerk GmbH");
    // Ein neuer Kunde bringt nicht den Empfänger des alten mit
    const anderer = (await stammdaten.createContact(actor, kontakt({ kundennummer: "10002", name: "Rheinpixel GmbH" }))).id;
    await rechnungen.updateDraft(actor, mitVorgabe.id, rechnung({ contactId: anderer }));
    expect((await rechnungen.getInvoice(mitVorgabe.id))!.contact!.name).toBe("Rheinpixel GmbH");
  });

  it("verlangt je Verwendung höchstens eine Vorgabe", async () => {
    const zweimal = [
      { ...niederlassung, art: "rechnung" as const, vorgabe: true },
      { ...niederlassung, name: "Zweite", art: "beides" as const, vorgabe: true },
    ];
    await expect(stammdaten.setLieferanschriften(actor, contactId, zweimal)).rejects.toThrow("Höchstens eine Rechnungsanschrift ist Vorgabe");
  });

  it("gibt den Empfänger vom Angebot an die Rechnung und deren Storno weiter", async () => {
    const angebot = await rechnungen.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-10-01",
      validUntil: "2026-10-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines: [line],
      empfaenger: niederlassung,
    });
    expect((await quotes.finalizeQuote(actor, angebot.id)).buyer).toMatchObject({ name: niederlassung.name });
    const entwurf = await quotes.quoteToInvoice(actor, angebot.id, "2026-10-05");
    expect(await empfaenger.empfaengerVon({ invoiceId: entwurf.id })).toMatchObject({ name: niederlassung.name });
    const final = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    expect(final.buyer).toMatchObject({ ort: "München" });
    const kopie = await rechnungen.copyInvoice(actor, final.id, "2026-11-01");
    expect((await rechnungen.getInvoice(kopie.id))!.contact!.name).toBe(niederlassung.name);
  });

  it("rechnet an einen Einmalkunden ab und ordnet die Rechnung später dem gespeicherten Kontakt zu", async () => {
    const laufkundschaft = await stammdaten.laufkundschaftFuerBeleg(actor);
    expect(await stammdaten.laufkundschaftFuerBeleg(actor)).toEqual(laufkundschaft);
    const draft = await rechnungen.createDraft(actor, rechnung({ contactId: laufkundschaft.id, empfaenger: einmalkunde }));
    const final = await rechnungen.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    expect(final.buyer).toMatchObject({ name: "Lena Fischer", ort: "Köln", email: einmalkunde.email });
    expect(final.buyer).not.toHaveProperty("kundennummer");

    const lena = (await stammdaten.createContact(actor, kontakt({ kundennummer: "10003", ...einmalkunde }))).id;
    await empfaenger.belegKontaktZuordnen(actor, { invoiceId: final.id }, lena);
    const danach = (await rechnungen.getInvoice(final.id))!;
    expect(danach.invoice.buyer).toEqual(final.buyer);
    expect(danach.contact!.id).toBe(lena);
    await expect(stammdaten.deleteContact(actor, lena)).rejects.toThrow("Belege an die Laufkundschaft");
  });

  it("ordnet nur Belege der Laufkundschaft um und braucht dafür keinen Entwurf", async () => {
    const draft = await rechnungen.createDraft(actor, rechnung());
    const final = await rechnungen.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    await expect(empfaenger.belegKontaktZuordnen(actor, { invoiceId: final.id }, contactId)).rejects.toThrow("gehört schon zu einem Kontakt");
    const laufkundschaft = await stammdaten.laufkundschaftFuerBeleg(actor);
    const offen = await rechnungen.createDraft(actor, rechnung({ contactId: laufkundschaft.id, empfaenger: einmalkunde }));
    await expect(empfaenger.belegKontaktZuordnen(actor, { invoiceId: offen.id }, contactId)).rejects.toThrow("Wähle den Kontakt im Entwurf");
  });
});
