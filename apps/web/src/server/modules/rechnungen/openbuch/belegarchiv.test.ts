import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

/** Archiv der Verkaufsbelege und Kopien von Abschlag, Auftragsbestätigung und Lieferschein */
describe.skipIf(!testDatabaseUrl)("Belege archivieren und kopieren (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let contactId: string;
  const actor = "belegarchiv";
  const heute = "2026-11-20";
  const lines = [{ description: "Messgerät MX-200", quantity: 4_000, unit: "Stk.", unitPrice: 120_00, taxRate: 1900 as const }];

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_document_archive, delivery_notes, delivery_note_drafts, order_confirmations, order_confirmation_number_counters,
      delivery_note_number_counters, quotes, quote_number_counters, audit_log, company, invoices, invoice_number_counters, contacts, journal_entries cascade`;
    await sql`insert into company (id, name, rechtsform, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, ust_id, kontenrahmen, versteuerung)
      values (1, 'Messtechnik GmbH', 'gmbh', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010', 'BY',
              'DE89370400440532013000', 'DE123456788', 'SKR03', 'soll')`;
    const kontakte = await import("../../stammdaten/index.ts");
    contactId = (
      await kontakte.createContact(actor, {
        kundennummer: "",
        name: "Nordwerk GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "DE136695976",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  const rechnung = async (issueDate = "2026-10-01") => {
    const { id } = await rechnungen.createDraft(actor, {
      ...(await rechnungen.newDraftDefaults(issueDate)),
      contactId,
      issueDate,
      serviceFrom: issueDate,
      serviceTo: issueDate,
      lines,
    });
    return rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
  };
  const angebot = async () =>
    rechnungen.finalizeQuote(
      actor,
      (
        await rechnungen.createQuoteDraft(actor, {
          contactId,
          issueDate: "2026-11-01",
          validUntil: "2026-11-25",
          serviceFrom: null,
          serviceTo: null,
          note: "",
          lines,
        })
      ).id,
    );
  type Direkt = Extract<Parameters<typeof rechnungen.createOrderConfirmation>[1], { contactId: string }>;
  const bestaetigung = async (mehr: Partial<Direkt> = {}) => {
    const input = rechnungen.orderConfirmationInputSchema.parse({ contactId, issueDate: "2026-10-02", lines, ...mehr });
    return (await rechnungen.createOrderConfirmation(actor, input, heute, { id: crypto.randomUUID() })).confirmation;
  };
  const lieferschein = async (confirmationId: string, zusatz = "") => {
    const { id } = await rechnungen.createDeliveryNoteDraft(actor, confirmationId, "2026-10-05");
    if (zusatz)
      await rechnungen.updateDeliveryNoteDraft(actor, id, {
        issueDate: "2026-10-05",
        deliveryDate: "2026-10-05",
        note: "",
        deliveryAddress: null,
        lines: [{ position: 1, quantity: 4_000, detail: zusatz }],
      });
    await rechnungen.finalizeDeliveryNote(actor, id);
    return id;
  };
  const inListe = async (auswahl = {}) => (await rechnungen.rechnungsliste(auswahl, "inhaber", heute)).invoices.map((r) => [r.number, r.archiviert]);

  it("archiviert eine offene Rechnung mit Grund und holt sie zurück; Forderung und Buchungen bleiben", async () => {
    const { id, number } = await rechnung();
    const vorher = await auswertungen.openPositions(heute);
    await rechnungen.archivieren(actor, { art: "rechnung", ids: [id], grund: "Klärt der Anwalt" });
    // Ein zweites Mal ändert nichts
    await rechnungen.archivieren(actor, { art: "rechnung", ids: [id, id], grund: "Anderer Grund" });
    expect(await rechnungen.archivangabe("rechnung", id)).toMatchObject({ grund: "Klärt der Anwalt", am: expect.any(Date) });
    expect(await inListe()).toEqual([[number, true]]);
    expect((await rechnungen.rechnungsliste({}, "inhaber", heute)).archiviert).toBe(1);
    expect(await auswertungen.openPositions(heute)).toEqual(vorher);
    expect(vorher.receivables.length).toBe(1);
    // Listen eines Zeitraums für die Steuerberatung bleiben vollständig, die ZIP der Liste folgt der Liste
    expect(await rechnungen.rechnungstreffer({}, heute)).toEqual([]);
    expect(await rechnungen.rechnungstreffer({ archiv: true }, heute)).toHaveLength(1);
    expect(await rechnungen.rechnungstreffer({}, heute, true)).toHaveLength(1);
    expect(await sql`select action, table_name from audit_log where table_name = 'openbuch_document_archive'`).toHaveLength(1);
    await rechnungen.zurueckholen(actor, { art: "rechnung", ids: [id] });
    expect(await rechnungen.archivangabe("rechnung", id)).toBeNull();
    expect(await inListe()).toEqual([[number, false]]);
  });

  it("lehnt Entwürfe und fremde Belege ab, ganz oder gar nicht", async () => {
    const entwurf = await rechnungen.createDraft(actor, { ...(await rechnungen.newDraftDefaults(heute)), contactId, issueDate: heute, lines });
    const { id } = await rechnung();
    await expect(rechnungen.archivieren(actor, { art: "rechnung", ids: [id, entwurf.id] })).rejects.toThrow("nur festgeschriebene Rechnungen");
    await expect(rechnungen.archivieren(actor, { art: "angebot", ids: [id] })).rejects.toThrow("nur festgeschriebene Angebote");
    expect(await sql`select 1 from openbuch_document_archive`).toHaveLength(0);
  });

  it("nimmt ein irrtümlich festgeschriebenes Angebot aus der Erinnerung vor dem Ablauf", async () => {
    const { id } = await angebot();
    expect(await rechnungen.expiringQuotes(heute)).toHaveLength(1);
    await rechnungen.archivieren(actor, { art: "angebot", ids: [id], grund: "Falscher Kunde" });
    expect(await rechnungen.expiringQuotes(heute)).toHaveLength(0);
    expect(await rechnungen.archivierteBelege("angebot")).toEqual(new Set([id]));
  });

  it("teilt Auftragsbestätigungen und Lieferscheine auf Liste und Archiv auf; die Suche findet beide", async () => {
    const [alt, neu] = [await bestaetigung(), await bestaetigung()];
    const [erster, zweiter] = [await lieferschein(alt.id), await lieferschein(neu.id)];
    await rechnungen.archivieren(actor, { art: "auftragsbestaetigung", ids: [alt.id] });
    await rechnungen.archivieren(actor, { art: "lieferschein", ids: [erster] });
    const seite = { limit: 50, offset: 0 };
    const ab = async (q: { archiv?: boolean; search?: string }) => {
      const { data, total } = await rechnungen.listOrderConfirmations({ ...seite, ...q });
      expect(total).toBe(data.length);
      return data.map((r) => r.id).sort();
    };
    const ls = async (q: { archiv?: boolean; search?: string }) => {
      const { data, total } = await rechnungen.listAllDeliveryNotes({ ...seite, ...q });
      expect(total).toBe(data.length);
      return data.map((r) => r.id).sort();
    };
    expect(await ab({ archiv: false })).toEqual([neu.id]);
    expect(await ab({ archiv: true })).toEqual([alt.id]);
    expect(await ab({ archiv: false, search: "Nordwerk" })).toEqual([alt.id, neu.id].sort());
    expect(await ab({ archiv: true, search: neu.number })).toEqual([]);
    expect(await ab({})).toHaveLength(2);
    await rechnungen.createDeliveryNoteDraft(actor, neu.id, heute);
    expect(await ls({ archiv: true })).toEqual([erster]);
    const liste = await ls({ archiv: false });
    expect(liste).toHaveLength(2);
    expect(liste).toContain(zweiter);
    expect(liste).not.toContain(erster);
    expect(await ls({ archiv: false, search: "Nordwerk" })).toHaveLength(3);
  });

  it("archiviert Erledigtes bis zu einem Tag auf einmal, Offenes und Späteres nicht", async () => {
    const offen = await rechnung("2026-09-01");
    const storniert = await rechnung("2026-09-02");
    const storno = await rechnungen.cancelInvoice(actor, storniert.id, "2026-09-03");
    const spaeter = await rechnung("2026-10-15");
    await rechnungen.cancelInvoice(actor, spaeter.id, "2026-10-16");
    const bestaetigt = await bestaetigung();
    const berechnet = await bestaetigung();
    const { id: entwurf } = await rechnungen.confirmationToInvoice(actor, berechnet.id, "2026-10-10");
    await rechnungen.finalizeInvoice(actor, entwurf, kleinunternehmerStand);
    const geliefert = await lieferschein(berechnet.id);
    const unberechnet = await lieferschein(bestaetigt.id);

    expect(await rechnungen.erledigteArchivieren(actor, "rechnung", "2026-09-30", heute)).toBe(2);
    expect(await rechnungen.archivierteBelege("rechnung")).toEqual(new Set([storniert.id, storno.id]));
    expect(await rechnungen.archivierteBelege("rechnung")).not.toContain(offen.id);
    expect(await rechnungen.erledigteArchivieren(actor, "rechnung", "2026-09-30", heute)).toBe(0);
    expect(await rechnungen.erledigteBelege("auftragsbestaetigung", heute, heute)).toEqual([berechnet.id]);
    expect(await rechnungen.erledigteBelege("lieferschein", heute, heute)).toEqual([geliefert]);
    expect(await rechnungen.erledigteBelege("lieferschein", heute, heute)).not.toContain(unberechnet);
    const { id: abgelehnt } = await angebot();
    await rechnungen.setQuoteDecision(actor, abgelehnt, "abgelehnt");
    await angebot();
    expect(await rechnungen.erledigteBelege("angebot", heute, heute)).toEqual([abgelehnt]);
  });

  it("lässt laufende Aufträge stehen: Abschlag, Teilrechnung, Rechnungsentwurf, offenes Angebot", async () => {
    const erledigt = (art: "auftragsbestaetigung" | "lieferschein") => rechnungen.erledigteBelege(art, heute, heute);
    const fest = (id: string) => rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
    const [mitAbschlag, inTeilen] = [await bestaetigung(), await bestaetigung()];
    const abschlag = await rechnungen.confirmationToAdvance(actor, mitAbschlag.id, "2026-10-10", { share: { kind: "prozent", value: 3_000 } });
    await fest(abschlag.id);
    const teil = await rechnungen.confirmationToInvoice(actor, inTeilen.id, "2026-10-10", { quantities: [{ position: 1, quantity: 1_000 }] });
    await fest(teil.id);
    const [erster, zweiter] = [await lieferschein(mitAbschlag.id), await lieferschein(inTeilen.id)];
    expect(await erledigt("auftragsbestaetigung")).toEqual([]);
    expect(await erledigt("lieferschein")).toEqual([]);

    const schluss = await rechnungen.confirmationToFinal(actor, mitAbschlag.id, "2026-10-20");
    const rest = await rechnungen.confirmationToInvoice(actor, inTeilen.id, "2026-10-20");
    // Als Entwurf noch nicht
    expect([await erledigt("auftragsbestaetigung"), await erledigt("lieferschein")]).toEqual([[], []]);
    await fest(schluss.id);
    await fest(rest.id);
    expect((await erledigt("auftragsbestaetigung")).sort()).toEqual([mitAbschlag.id, inTeilen.id].sort());
    expect((await erledigt("lieferschein")).sort()).toEqual([erster, zweiter].sort());

    // Direkt aus dem Angebot: erledigt, sobald das Angebot abgerechnet ist
    const { id: angebotId } = await angebot();
    await rechnungen.setQuoteDecision(actor, angebotId, "angenommen");
    const { id: ausAngebot } = await rechnungen.createQuoteDeliveryNoteDraft(actor, angebotId, "2026-11-10");
    await rechnungen.finalizeDeliveryNote(actor, ausAngebot);
    expect(await erledigt("lieferschein")).not.toContain(ausAngebot);
    const { id: rechnungId } = await rechnungen.quoteToInvoice(actor, angebotId, "2026-11-12");
    expect(await erledigt("lieferschein")).not.toContain(ausAngebot);
    expect(await rechnungen.erledigteBelege("angebot", heute, heute)).toEqual([]);
    await fest(rechnungId);
    expect(await erledigt("lieferschein")).toContain(ausAngebot);
    expect(await rechnungen.erledigteBelege("angebot", heute, heute)).toEqual([angebotId]);
  });

  it("kopiert eine Abschlagsrechnung als gewöhnlichen Entwurf ohne Bezug zum Auftrag", async () => {
    const ab = await bestaetigung();
    const abschlag = await rechnungen.confirmationToAdvance(actor, ab.id, "2026-11-10", { share: { kind: "prozent", value: 3_000 } });
    await rechnungen.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    const kopie = await rechnungen.copyInvoice(actor, abschlag.id, heute);
    expect(kopie).toMatchObject({ status: "draft", kind: "rechnung", variant: null, advanceType: null, quoteId: null, gross: abschlag.gross });
    await rechnungen.cancelInvoice(actor, abschlag.id, heute);
    await expect(rechnungen.copyInvoice(actor, abschlag.id, heute, { replacement: true })).rejects.toThrow("lassen sich nicht kopieren");
  });

  it("füllt aus einer Auftragsbestätigung das Formular der nächsten: gleicher Betrag, ohne Leistungszeit und Bestellnummer", async () => {
    const original = await bestaetigung({
      discount: { kind: "prozent", value: 500 },
      serviceFrom: "2026-10-05",
      serviceTo: "2026-10-06",
      buyerOrderReference: "PO-7",
      taxTreatment: "bauleistung_13b",
      exemptionReason: "Steuerschuldnerschaft des Leistungsempfängers (§ 13b UStG).",
      lines: [{ ...lines[0]!, detail: "Mit Koffer", taxRate: 0, discount: { kind: "betrag", value: 20_00 }, heading: "Geräte" }] as Direkt["lines"],
    });
    const vorlage = await rechnungen.bestaetigungsvorlage(original.id);
    expect(vorlage).toMatchObject({
      number: original.number,
      contactId,
      discount: { kind: "prozent", value: 500 },
      steuer: { taxTreatment: "bauleistung_13b" },
    });
    expect(vorlage.lines).toMatchObject([
      { description: "Messgerät MX-200", detail: "Mit Koffer", heading: "Geräte", discount: { kind: "betrag", value: 20_00 } },
    ]);
    expect(vorlage).not.toHaveProperty("buyerOrderReference");
    const { steuer, discount, priceMode } = vorlage;
    const kopie = await bestaetigung({ ...steuer, discount, priceMode, lines: vorlage.lines as Direkt["lines"] } as Partial<Direkt>);
    expect(kopie.gross).toBe(original.gross);
    await expect(rechnungen.bestaetigungsvorlage(crypto.randomUUID())).rejects.toThrow("nicht gefunden");
  });

  it("kopiert einen Lieferschein frei: ohne Seriennummern, ohne die Mengen der Auftragsbestätigung zu berühren", async () => {
    const ab = await bestaetigung();
    const id = await lieferschein(ab.id, "Seriennummer 4711");
    const vorher = await rechnungen.confirmationDeliveryState(ab.id);
    const kopie = await rechnungen.lieferscheinKopieren(actor, id, heute);
    const note = await rechnungen.getDeliveryNote(kopie.id);
    expect(note).toMatchObject({ status: "draft", confirmation: null, contactId, deliveryDate: heute });
    expect(note?.lines).toMatchObject([{ description: "Messgerät MX-200", detail: "", quantity: 4_000, unit: "Stk." }]);
    await rechnungen.finalizeDeliveryNote(actor, kopie.id);
    expect(await rechnungen.confirmationDeliveryState(ab.id)).toEqual(vorher);
  });
});
