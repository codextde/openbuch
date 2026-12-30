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
    await rechnungen.belegKontaktZuordnen(actor, { invoiceId: final.id }, lena);
    const danach = (await rechnungen.getInvoice(final.id))!;
    expect(danach.invoice.buyer).toEqual(final.buyer);
    expect(danach.contact!.id).toBe(lena);
    await expect(stammdaten.deleteContact(actor, lena)).rejects.toThrow("Belege an die Laufkundschaft");
  });

  it("ordnet nur Belege der Laufkundschaft um und braucht dafür keinen Entwurf", async () => {
    const draft = await rechnungen.createDraft(actor, rechnung());
    const final = await rechnungen.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    await expect(rechnungen.belegKontaktZuordnen(actor, { invoiceId: final.id }, contactId)).rejects.toThrow("gehört schon zu einem Kontakt");
    const laufkundschaft = await stammdaten.laufkundschaftFuerBeleg(actor);
    const offen = await rechnungen.createDraft(actor, rechnung({ contactId: laufkundschaft.id, empfaenger: einmalkunde }));
    await expect(rechnungen.belegKontaktZuordnen(actor, { invoiceId: offen.id }, contactId)).rejects.toThrow("Wähle den Kontakt im Entwurf");
  });

  /** Kontakt je Beleg, wie ihn Listen, offene Posten und Auswertungen lesen */
  const kunden = async (tabelle: "invoices" | "quotes" | "order_confirmations" | "delivery_notes") =>
    (await sql`select k.name from ${sql(tabelle)} b join contacts k on k.id = haben_openbuch_kontakt(b.id, b.contact_id) order by b.id`).map(
      (r) => r.name as string,
    );
  const angebotAn = async (extra: Record<string, unknown>) => {
    const eingabe = { contactId, issueDate: "2026-10-01", validUntil: "2026-10-31", serviceFrom: null, serviceTo: null, note: "", lines: [line], ...extra };
    const { id } = await rechnungen.createQuoteDraft(actor, eingabe);
    await quotes.finalizeQuote(actor, id);
    return id;
  };
  const bestaetigen = async (quoteId: string) => {
    await rechnungen.setQuoteDecision(actor, quoteId, "angenommen");
    const [{ heute } = { heute: "" }] = await sql<{ heute: string }[]>`select to_char(now() at time zone 'Europe/Berlin', 'YYYY-MM-DD') as heute`;
    const { confirmation } = await rechnungen.createOrderConfirmation(actor, { quoteId }, heute, { id: crypto.randomUUID() });
    return { id: confirmation.id, heute };
  };
  const lenaAnlegen = async () => (await stammdaten.createContact(actor, kontakt({ kundennummer: "10003", ...einmalkunde }))).id;

  it("nimmt vom Angebot bis zum Storno alles mit, wenn der Einmalkunde ein Kontakt wird", async () => {
    const { id: laufkundschaft } = await stammdaten.laufkundschaftFuerBeleg(actor);
    const angebot = await angebotAn({ contactId: laufkundschaft, empfaenger: einmalkunde });
    const { id: bestaetigung, heute } = await bestaetigen(angebot);
    const entwurf = await rechnungen.confirmationToInvoice(actor, bestaetigung, heute);
    expect(await empfaenger.empfaengerVon({ invoiceId: entwurf.id })).toMatchObject({ name: "Lena Fischer", ort: "Köln" });
    const fest = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    expect(fest.buyer).toMatchObject({ name: "Lena Fischer", eigenerEmpfaenger: true });
    await rechnungen.cancelInvoice(actor, fest.id, heute);
    // Ein anderer Einmalkunde bleibt bei der Laufkundschaft
    const fremd = await rechnungen.createDraft(actor, rechnung({ contactId: laufkundschaft, empfaenger: { ...einmalkunde, name: "Paul Kern" } }));
    await rechnungen.finalizeInvoice(actor, fremd.id, kleinunternehmerStand);

    const lena = await lenaAnlegen();
    await rechnungen.belegKontaktZuordnen(actor, { invoiceId: fest.id }, lena);
    expect((await kunden("invoices")).sort()).toEqual(["Laufkundschaft", "Lena Fischer", "Lena Fischer"]);
    expect([await kunden("quotes"), await kunden("order_confirmations")]).toEqual([["Lena Fischer"], ["Lena Fischer"]]);
    // Was danach entsteht, gehört gleich ihr: die neue Rechnung aus der Bestätigung und deren Storno
    const neu = await rechnungen.confirmationToInvoice(actor, bestaetigung, heute);
    expect(neu.contactId).toBe(lena);
    await rechnungen.finalizeInvoice(actor, neu.id, kleinunternehmerStand);
    await rechnungen.cancelInvoice(actor, neu.id, heute);
    expect((await kunden("invoices")).filter((name) => name === "Laufkundschaft")).toHaveLength(1);
  }, 30_000);

  it("rechnet ein Angebot ab, das inzwischen einem Kontakt gehört, und zieht seinen Abschlag ab", async () => {
    const { id: laufkundschaft } = await stammdaten.laufkundschaftFuerBeleg(actor);
    const angebot = await angebotAn({ contactId: laufkundschaft, empfaenger: einmalkunde });
    const abschlag = await rechnungen.createDraft(
      actor,
      rechnung({
        contactId: laufkundschaft,
        empfaenger: einmalkunde,
        quoteId: angebot,
        variant: "abschlag",
        advanceType: "teilleistung",
        lines: [{ ...line, unitPrice: 10_000 }],
      }),
    );
    await rechnungen.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    const lena = await lenaAnlegen();
    await rechnungen.belegKontaktZuordnen(actor, { quoteId: angebot }, lena);
    const schluss = await quotes.quoteToInvoice(actor, angebot, "2026-10-05", "schluss");
    expect(schluss).toMatchObject({ contactId: lena, net: 40_000 });

    // Laufende Positionen desselben Weges: Die Vorlage entsteht für den Kontakt, nicht für die Laufkundschaft
    const laufend = await angebotAn({ contactId: laufkundschaft, empfaenger: einmalkunde, recurrence: "P1M", lines: [line, { ...line, recurring: true }] });
    await rechnungen.belegKontaktZuordnen(actor, { quoteId: laufend }, lena);
    const { quoteTemplate, takeOverQuote } = await import("./recurring-from-quote.ts");
    const { db } = await import("../../db/index.ts");
    expect((await quoteTemplate(laufend)).vorlage.contactId).toBe(lena);
    await expect(db.transaction((tx) => takeOverQuote(tx, laufend, { contactId: lena, nextDate: "2026-11-01" }))).resolves.toEqual({});
  }, 30_000);

  it("storniert und korrigiert Rechnungen, deren Kunde inzwischen in einem anderen Kontakt steht", async () => {
    const { id: laufkundschaft } = await stammdaten.laufkundschaftFuerBeleg(actor);
    const fest = async (extra: Record<string, unknown>) =>
      rechnungen.finalizeInvoice(actor, (await rechnungen.createDraft(actor, rechnung(extra))).id, kleinunternehmerStand);
    const einmalig = await fest({ contactId: laufkundschaft, empfaenger: einmalkunde });
    const lena = await lenaAnlegen();
    await rechnungen.belegKontaktZuordnen(actor, { invoiceId: einmalig.id }, lena);
    expect(await rechnungen.cancelInvoice(actor, einmalig.id, "2026-10-05")).toMatchObject({ contactId: lena, status: "final" });

    const alt = await fest({});
    const ziel = (await stammdaten.createContact(actor, kontakt({ kundennummer: "10004", name: "Nordwerk Süd GmbH" }))).id;
    await stammdaten.kontakteZusammenfuehren(actor, { ziel, quelle: contactId });
    const korrektur = await rechnungen.createCorrection(actor, alt.id, "2026-10-05");
    expect(korrektur.contactId).toBe(ziel);
    const weniger = (kunde: string) => rechnung({ contactId: kunde, issueDate: "2026-10-05", lines: [{ ...line, unitPrice: -10_000 }] });
    await expect(rechnungen.updateDraft(actor, korrektur.id, weniger(lena))).rejects.toThrow("Eine Korrektur bleibt beim Kunden");
    await rechnungen.updateDraft(actor, korrektur.id, weniger(ziel));
    expect(await rechnungen.finalizeInvoice(actor, korrektur.id, kleinunternehmerStand)).toMatchObject({ contactId: ziel, status: "final" });
  }, 30_000);

  it("zieht bei der Laufkundschaft nur Abschläge desselben Einmalkunden ab", async () => {
    const { id: laufkundschaft } = await stammdaten.laufkundschaftFuerBeleg(actor);
    const paul = { ...einmalkunde, name: "Paul Kern", strasse: "Buchenweg 1" };
    const an = (wer: typeof einmalkunde, extra: Record<string, unknown> = {}) => rechnung({ contactId: laufkundschaft, empfaenger: wer, ...extra });
    const { id } = await rechnungen.createDraft(
      actor,
      an(einmalkunde, { variant: "abschlag", advanceType: "teilleistung", lines: [{ ...line, unitPrice: 10_000 }] }),
    );
    await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
    await expect(rechnungen.createDraft(actor, an(paul, { variant: "schluss", deducts: [id] }))).rejects.toThrow("gehört zu einem anderen Kunden");
    const schluss = await rechnungen.createDraft(actor, an({ ...einmalkunde, name: " lena  fischer" }, { variant: "schluss", deducts: [id] }));
    expect(schluss.net).toBe(40_000);
    // Beim Speichern ohne Empfänger gilt der am Entwurf
    await rechnungen.updateDraft(actor, schluss.id, rechnung({ contactId: laufkundschaft, variant: "schluss", deducts: [id] }));
    await expect(rechnungen.updateDraft(actor, schluss.id, an(paul, { variant: "schluss", deducts: [id] }))).rejects.toThrow("gehört zu einem anderen Kunden");
  }, 30_000);

  it("schickt Rechnung und Mahnung nur an die Adresse des eigenen Empfängers", async () => {
    const { empfaengerMitQuelle } = await import("./mail-empfaenger.ts");
    const mail = async (extra: Record<string, unknown>) => {
      const { id } = await rechnungen.createDraft(actor, rechnung(extra));
      const { buyer } = await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
      return Promise.all((["rechnung", "mahnung"] as const).map(async (versand) => (await empfaengerMitQuelle({ buyer, contactId }, versand)).to));
    };
    expect(await mail({ empfaenger: niederlassung })).toEqual([niederlassung.email, niederlassung.email]);
    expect(await mail({ empfaenger: { ...niederlassung, email: "" } })).toEqual(["buchhaltung@nordwerk.example", "buchhaltung@nordwerk.example"]);
  }, 30_000);

  it("schreibt der Laufkundschaft keinen gemeinsamen Brief", async () => {
    const { id: laufkundschaft } = await stammdaten.laufkundschaftFuerBeleg(actor);
    const { id } = await rechnungen.createDraft(actor, rechnung({ contactId: laufkundschaft, empfaenger: einmalkunde }));
    await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
    const { offeneRechnungen } = await import("./offene-rechnungen.ts");
    const { kontoDatei } = await import("../auswertungen/kontaktkonto-datei.ts");
    expect(await offeneRechnungen(laufkundschaft)).toBeNull();
    const jahr = { von: "2026-01-01", bis: "2026-12-31" };
    expect(await kontoDatei(laufkundschaft, "kunde", jahr, "saldenbestaetigung", "2026-12-31")).toBeNull();
  });
});
