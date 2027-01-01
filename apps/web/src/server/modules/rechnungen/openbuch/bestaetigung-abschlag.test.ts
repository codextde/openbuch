import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@haben/core";
import { today } from "../../../today.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

describe.skipIf(!testDatabaseUrl)("Abschläge und Schlussrechnung zur Auftragsbestätigung, Lieferschein zum Angebot (Postgres)", () => {
  let rechnungen: typeof import("../index.ts");
  let confirmations: typeof import("../order-confirmations.ts");
  let contacts: typeof import("../../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-05";
  let contactId: string;
  const lines = [
    { description: "Dachstuhl liefern und aufstellen", quantity: 1000, unit: "Psch." as const, unitPrice: 100_000_00, taxRate: 1900 as const },
    { description: "Fachbuch Holzbau", quantity: 1000, unit: "Stk." as const, unitPrice: 10_000_00, taxRate: 700 as const },
  ];
  const PLAN = [
    { label: "Anzahlung", share: { kind: "prozent" as const, value: 3000 }, due: "Auftragserteilung" },
    { label: "Abschlag", share: { kind: "prozent" as const, value: 4000 }, due: "Lieferung" },
    { label: "Schlussrechnung", share: { kind: "rest" as const }, due: "Abnahme" },
  ];

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    confirmations = await import("../order-confirmations.ts");
    contacts = await import("../../stammdaten/contacts.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate delivery_notes, delivery_note_drafts, openbuch_delivery_note_quotes, order_confirmations, quote_choices, quote_lines, quotes,
      quote_number_counters, invoices, invoice_number_counters, journal_lines, journal_entries, contact_versions, contacts, company, order_confirmation_number_counters, delivery_note_number_counters cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Zimmerei Muster', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    contactId = (
      await contacts.createContact(actor, {
        kundennummer: "",
        name: "Bauherr GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  async function angebot(paymentPlan: typeof PLAN | [] = PLAN) {
    const draft = await rechnungen.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-10-01",
      validUntil: "2026-10-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      paymentPlan,
      lines,
    } as never);
    const quote = await rechnungen.finalizeQuote(actor, draft.id);
    await rechnungen.setQuoteDecision(actor, quote.id, "angenommen");
    await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
    return quote;
  }
  async function bestaetigt(paymentPlan: typeof PLAN | [] = PLAN, auswahl?: { position: number; quantity: number }[]) {
    const quote = await angebot(paymentPlan);
    const { confirmation } = await confirmations.createOrderConfirmation(
      actor,
      { quoteId: quote.id, ...(auswahl ? { lines: auswahl } : {}) } as never,
      "2026-10-02",
      { id: crypto.randomUUID() },
    );
    return { quote, confirmation };
  }
  const festschreiben = async (entwurf: Promise<{ id: string }>) => rechnungen.finalizeInvoice(actor, (await entwurf).id, kleinunternehmerStand);
  const positionen = (id: string) =>
    sql`select description, unit_price::int as preis, tax_rate as satz, deduction_of is not null as abzug from invoice_lines where invoice_id = ${id} order by position`;

  it("rechnet den Zahlungsplan des Angebots an der Bestätigung ab, je Steuersatz, und zieht die Abschläge ab", async () => {
    const { quote, confirmation } = await bestaetigt();
    expect(await rechnungen.bestaetigungAbrechnung(confirmation.id, heute)).toMatchObject({ abschlagMoeglich: true, schlussMoeglich: false });
    const erster = await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 0 }));
    expect(erster).toMatchObject({ variant: "abschlag", advanceType: "anzahlung", orderConfirmationId: confirmation.id, quoteId: null, net: 33_000_00 });
    expect(await positionen(erster.id)).toMatchObject([
      { description: `1. Anzahlung 30\u00a0% gemäß Auftragsbestätigung ${confirmation.number} vom 02.10.2026`, preis: 30_000_00, satz: 1900 },
      { preis: 3_000_00, satz: 700 },
    ]);
    await expect(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 0 })).rejects.toThrow(/Zeile 1 des Zahlungsplans gibt es schon/);
    await expect(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 2 })).rejects.toThrow(/Schlussrechnung/);
    const zweiter = await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 1 }));
    const abrechnung = await rechnungen.bestaetigungAbrechnung(confirmation.id, heute);
    expect(abrechnung?.plan?.rows.map((r) => [r.status, r.invoice?.number ?? null])).toEqual([
      ["festgeschrieben", erster.number],
      ["festgeschrieben", zweiter.number],
      ["offen", null],
    ]);
    expect(abrechnung?.plan?.progress).toMatchObject({ billed: 90_790_00, total: 129_700_00, percent: 7000 });

    // Neben Abschlägen nur die Schlussrechnung, und das Angebot rechnet nicht mehr selbst ab
    await expect(rechnungen.confirmationToInvoice(actor, confirmation.id, heute)).rejects.toThrow(/mit der Schlussrechnung ab/);
    await expect(rechnungen.quoteToInvoice(actor, quote.id, heute)).rejects.toThrow(/Zur Auftragsbestätigung/);
    const schluss = await festschreiben(rechnungen.confirmationToFinal(actor, confirmation.id, heute));
    expect(schluss).toMatchObject({ variant: "schluss", net: 33_000_00, gross: 38_910_00, orderConfirmationId: confirmation.id });
    expect((await positionen(schluss.id)).filter((p) => p.abzug)).toHaveLength(4);
    expect((await rechnungen.bestaetigungAbrechnung(confirmation.id, heute))?.plan?.rows[2]).toMatchObject({ status: "festgeschrieben" });
    await expect(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 1 })).rejects.toThrow(/Abschläge gehen dann nicht mehr/);
  });

  it("setzt das Rechnungsdatum von Abschlag und Schlussrechnung beim Festschreiben (#4545)", async () => {
    const { confirmation } = await bestaetigt();
    const frueher = addDays(heute, -3);
    for (const entwurf of [
      await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, frueher, { planRow: 0 })),
      await festschreiben(rechnungen.confirmationToFinal(actor, confirmation.id, frueher)),
    ]) {
      expect(entwurf).toMatchObject({ dateOnFinalize: true, issueDate: today() });
      expect(entwurf.dueDate > entwurf.issueDate).toBe(true);
    }
  });

  it("nimmt ohne Plan Prozent oder Betrag und lässt nicht mehr als den Auftrag berechnen", async () => {
    const { confirmation } = await bestaetigt([]);
    const abschlag = await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { share: { kind: "betrag", value: 22_000_00 } }));
    expect(abschlag.net).toBe(22_000_00);
    expect((await positionen(abschlag.id)).map((p) => p.preis)).toEqual([20_000_00, 2_000_00]);
    await expect(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { share: { kind: "prozent", value: 9000 } })).rejects.toThrow(
      "der Auftrag hat 129.700,00",
    );
    const zweiter = await rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { share: { kind: "prozent", value: 1000 } });
    expect((await positionen(zweiter.id))[0]!.description).toMatch(/^2\. Abschlag 10\s% gemäß Auftragsbestätigung/);
  });

  it("verlangt alle Abschläge der Bestätigung in der Schlussrechnung", async () => {
    const { confirmation } = await bestaetigt();
    await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 0 }));
    const zweiter = await rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 1 });
    const schluss = await rechnungen.confirmationToFinal(actor, confirmation.id, heute);
    // Der zweite Abschlag wird festgeschrieben, während die Schlussrechnung noch Entwurf ist
    const { number } = await rechnungen.finalizeInvoice(actor, zweiter.id, kleinunternehmerStand);
    await expect(rechnungen.finalizeInvoice(actor, schluss.id, kleinunternehmerStand)).rejects.toThrow(
      `Abschlagsrechnung ${number} zur Auftragsbestätigung ist noch nicht abgezogen`,
    );
  });

  it("lässt nach dem Storno des Abschlags wieder eine normale Rechnung zu", async () => {
    const { confirmation } = await bestaetigt();
    const abschlag = await festschreiben(rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 0 }));
    await rechnungen.cancelInvoice(actor, abschlag.id, heute);
    expect((await festschreiben(rechnungen.confirmationToInvoice(actor, confirmation.id, heute))).net).toBe(110_000_00);
  });

  it("rechnet den Plan bei einer Teilbestätigung auf den bestätigten Teil", async () => {
    const { confirmation } = await bestaetigt(PLAN, [{ position: 2, quantity: 1000 }]);
    const abschlag = await rechnungen.confirmationToAdvance(actor, confirmation.id, heute, { planRow: 0 });
    expect(await positionen(abschlag.id)).toMatchObject([{ preis: 3_000_00, satz: 700 }]);
  });

  it("macht aus dem angenommenen Angebot direkt einen Lieferschein, der nicht noch einmal abgerechnet wird", async () => {
    const quote = await angebot();
    const entwurf = await rechnungen.createQuoteDeliveryNoteDraft(actor, quote.id, heute);
    const { number } = await rechnungen.finalizeDeliveryNote(actor, entwurf.id);
    const note = await rechnungen.getDeliveryNote(entwurf.id);
    expect(note).toMatchObject({ number, lines: [{ description: "Dachstuhl liefern und aufstellen" }, { description: "Fachbuch Holzbau" }] });
    const [stored] = await sql`select document -> 'reference' as bezug from delivery_notes where id = ${entwurf.id}`;
    expect(stored!.bezug).toEqual({ kind: "angebot", number: quote.number, issueDate: "2026-10-01" });
    expect((await rechnungen.listDeliveryNotes({ quoteId: quote.id })).map((n) => n.number)).toEqual([number]);
    expect(await rechnungen.billableDeliveryNotes()).toEqual([]);
    expect(await rechnungen.billingState(entwurf.id)).toEqual({
      billable: false,
      reason: `Lieferschein ${number} gehört zu Angebot ${quote.number}. Rechne dort ab.`,
    });
    await expect(rechnungen.setQuoteDecision(actor, quote.id, null)).rejects.toThrow(`Lieferschein ${number} festgeschrieben`);
    await expect(sql`delete from openbuch_delivery_note_quotes where id = ${entwurf.id}`).rejects.toThrow(/Bezug von Lieferschein/);

    // Die Korrektur behält den Bezug
    const korrektur = await rechnungen.correctDeliveryNote(actor, entwurf.id, heute);
    await rechnungen.finalizeDeliveryNote(actor, korrektur.id);
    expect((await rechnungen.listDeliveryNotes({ quoteId: quote.id })).map((n) => n.replacedBy !== null)).toEqual([false, true]);
    expect((await rechnungen.billingState(korrektur.id)).billable).toBe(false);
  });

  it("zählt den Lieferschein aus dem Angebot an der Bestätigung, die erst danach entsteht", async () => {
    const quote = await angebot([]);
    const entwurf = await rechnungen.createQuoteDeliveryNoteDraft(actor, quote.id, heute);
    // Nur die zweite Position ist geliefert; im Lieferschein ist sie die einzige und deshalb Nummer 1
    const { lines: zeilen } = (await rechnungen.getDeliveryNote(entwurf.id))!;
    const { description, quantity, unit } = zeilen[1]!;
    await sql`update delivery_note_drafts set lines = ${JSON.stringify([{ position: 1, description, quantity, unit }])}::text::jsonb where id = ${entwurf.id}`;
    const { number } = await rechnungen.finalizeDeliveryNote(actor, entwurf.id);
    const { confirmation } = await confirmations.createOrderConfirmation(actor, { quoteId: quote.id } as never, heute, { id: crypto.randomUUID() });

    const stand = (await rechnungen.confirmationDeliveryState(confirmation.id))!;
    expect(stand.lines).toMatchObject([
      { position: 1, delivered: 0, open: 1000 },
      { position: 2, delivered: 1000, open: 0 },
    ]);
    expect(stand.deliveryNotes.map((n) => n.number)).toEqual([number]);
    expect((await rechnungen.deliveryStatusByConfirmation([confirmation.id])).get(confirmation.id)).toBe("partial");
    // Der nächste Lieferschein nennt nur noch den Rest, die Rechnung über Geliefertes nur das Buch
    const rest = await rechnungen.createDeliveryNoteDraft(actor, confirmation.id, heute);
    expect((await rechnungen.getDeliveryNote(rest.id))!.lines).toMatchObject([{ quantity: 1000 }, { quantity: 0 }]);
    const rechnung = await rechnungen.confirmationToInvoice(actor, confirmation.id, heute, { scope: "geliefert" });
    expect(await positionen(rechnung.id)).toMatchObject([{ description: "Fachbuch Holzbau" }]);

    // Storniert zählt er nicht mehr
    await rechnungen.cancelDeliveryNote(actor, entwurf.id, heute);
    expect((await rechnungen.confirmationDeliveryState(confirmation.id))!.lines.map((l) => l.delivered)).toEqual([0, 0]);
  });

  it("legt den Lieferschein nach einer Bestätigung dort an und löscht mit dem Entwurf den Bezug", async () => {
    const { quote, confirmation } = await bestaetigt();
    await expect(rechnungen.createQuoteDeliveryNoteDraft(actor, quote.id, heute)).rejects.toThrow(`Auftragsbestätigung ${confirmation.number}`);
    const zweites = await angebot();
    const entwurf = await rechnungen.createQuoteDeliveryNoteDraft(actor, zweites.id, heute);
    await rechnungen.deleteDeliveryNoteDraft(actor, entwurf.id);
    expect(await sql`select 1 from openbuch_delivery_note_quotes`).toHaveLength(0);
  });
});
