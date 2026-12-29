import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STRIPE_KEY } from "../../test-zahlungsanbieter.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR } from "../kundenportal/test-portal.ts";
import { type OnlineUmgebung, onlineUmgebung } from "../kundenportal/test-online.ts";

/* Von der bezahlten Seite bis zur Buchung: Umsatz und Gebühr kommen über den Abruf von Stripe, zugeordnet wird über die Kennung */
describe.skipIf(!testDatabaseUrl)("Online-Zahlung buchen (Postgres)", () => {
  let u: OnlineUmgebung;

  beforeAll(async () => {
    u = await onlineUmgebung();
  });
  afterAll(() => u?.ende());
  beforeEach(() => u.zuruecksetzen());

  type Anfang = Awaited<ReturnType<OnlineUmgebung["anfang"]>>;

  const bezahlen = async ({ invoice, linkId }: Pick<Anfang, "invoice" | "linkId">, betrag = 119_000) => {
    await u.m.online.beginneZahlung({ linkId, invoiceId: invoice.id, provider: "stripe", betrag });
    const zahlung = u.falsch.letzte();
    u.falsch.setze(zahlung.id, "bezahlt");
    return zahlung;
  };
  const stand = async (id: string) => (await u.m.rechnungen.listInvoices("2099-01-01", id)).find((i) => i.id === id)!;
  const saldo = async (konto: string) => {
    const [row] = await u.sql`select coalesce(sum(debit - credit), 0)::int as s from journal_lines where account = ${konto}`;
    return row!.s as number;
  };

  it("bucht die Zahlung auf die Rechnung und die Gebühr als eigenen Umsatz", async () => {
    const a = await u.anfang();
    await u.abrufVerbinden();
    const zahlung = await bezahlen(a);
    expect(await u.m.online.runDueOnlineZahlungen()).toEqual({ bezahlt: 1, gebucht: 1, fehler: [] });

    expect(await stand(a.invoice.id)).toMatchObject({ open: 0, listStatus: "bezahlt" });
    const umsaetze = await u.sql`select amount from bank_transactions order by amount desc`;
    expect(umsaetze.map((t) => Number(t.amount))).toEqual([119_000, -1_810]);
    const [row] = await u.sql`select status, booking_ref, transaction_id from openbuch_payment_requests`;
    expect(row).toMatchObject({ status: "bezahlt", booking_ref: zahlung.umsatz });
    expect(row!.transaction_id).not.toBeNull();
    expect(await u.m.online.portalZahlung(a.invoice.id)).toBeNull();
    // Ein zweiter Lauf bucht nichts noch einmal
    expect(await u.m.online.runDueOnlineZahlungen()).toEqual({ bezahlt: 0, gebucht: 0, fehler: [] });
    expect(await u.sql`select 1 from allocations`).toHaveLength(1);
  });

  it("bucht ein abgezogenes Skonto mit aus, die Rechnung ist danach bezahlt", async () => {
    const a = await u.anfang({ mehr: { skonto: [{ days: 7, percent: 200 }] } });
    await u.abrufVerbinden();
    await bezahlen(a, 116_620);
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ gebucht: 1, fehler: [] });
    expect(await stand(a.invoice.id)).toMatchObject({ open: 0, listStatus: "bezahlt" });
    // Skonto mindert Erlös und Umsatzsteuer (§ 17 Abs. 1 UStG): 23,80 € sind 20,00 € und 3,80 €
    expect(await saldo("8730")).toBe(2_000);
  });

  it("wartet ohne verbundenen Abruf auf den Umsatz, mahnt nicht und bietet nichts mehr an", async () => {
    const a = await u.anfang();
    await bezahlen(a);
    expect(await u.m.online.runDueOnlineZahlungen()).toEqual({ bezahlt: 1, gebucht: 0, fehler: [] });
    expect(await u.m.online.portalZahlung(a.invoice.id)).toMatchObject({ art: "bezahlt", betrag: 119_000, ganz: true });
    expect((await u.m.rechnungen.dunningHoldsFor([a.invoice.id], "2027-01-01")).get(a.invoice.id)).toMatchObject({ zahlung: true });
    expect(await u.m.online.onlineZahlungZur(a.invoice.id)).toMatchObject({ zahlungen: [{ status: "bezahlt", methode: "card", gebucht: false }] });

    await u.abrufVerbinden();
    const [verbindung] = await u.sql`select id from psp_connections`;
    await u.m.psp.abrufen("system:stripeabruf", verbindung!.id as string);
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ gebucht: 1 });
    expect(await stand(a.invoice.id)).toMatchObject({ open: 0 });
  });

  it("fragt nach der Kennung des Umsatzes noch einmal, wenn Stripe sie erst später nennt", async () => {
    const a = await u.anfang();
    await u.abrufVerbinden();
    const zahlung = await bezahlen(a);
    const umsatz = zahlung.umsatz;
    zahlung.umsatz = "";
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ bezahlt: 1, gebucht: 0 });
    zahlung.umsatz = umsatz;
    const [verbindung] = await u.sql`select id from psp_connections`;
    await u.m.psp.abrufen("system:stripeabruf", verbindung!.id as string);
    await u.m.online.runDueOnlineZahlungen();
    expect(await stand(a.invoice.id)).toMatchObject({ open: 0 });
  });

  it("lässt den Umsatz offen, wenn die Rechnung inzwischen anders bezahlt ist, und versucht es nicht wieder", async () => {
    const a = await u.anfang();
    await u.abrufVerbinden();
    await bezahlen(a);
    await u.ueberweisen(a.invoice.id, 119_000);
    const lauf = await u.m.online.runDueOnlineZahlungen();
    expect(lauf).toMatchObject({ bezahlt: 1, gebucht: 0 });
    expect(lauf.fehler).toEqual([expect.stringContaining("Online-Zahlung nicht gebucht")]);
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ gebucht: 0, fehler: [] });
    expect(await u.sql`select 1 from allocations`).toHaveLength(1);
  });

  it("nimmt eine Zahlung noch an, die der Kunde auf einer ersetzten Seite abschließt", async () => {
    const a = await u.anfang({ provider: "mollie" });
    await u.verbinden();
    const beginnen = (provider: "mollie" | "stripe") => u.m.online.beginneZahlung({ linkId: a.linkId, invoiceId: a.invoice.id, provider, betrag: 119_000 });
    await beginnen("mollie");
    const alt = u.falsch.letzte();
    await beginnen("stripe");
    const neu = u.falsch.letzte();
    expect(await u.sql`select provider, status, settled from openbuch_payment_requests order by created_at`).toMatchObject([
      { provider: "mollie", status: "abgelaufen", settled: false },
      { provider: "stripe", status: "offen", settled: false },
    ]);
    u.falsch.setze(alt.id, "bezahlt", "ideal");
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ bezahlt: 1 });
    // Die Seite von Stripe ist zu, sonst könnte der Kunde ein zweites Mal zahlen
    expect(neu.zustand).toBe("zu");
    expect(await u.m.online.portalZahlung(a.invoice.id)).toMatchObject({ art: "bezahlt" });
    await expect(beginnen("stripe")).rejects.toThrow(u.m.online.ZahlungVeraltetError);
  });

  it("bucht nach der Meldung von selbst, ohne dass Stripe darauf wartet", async () => {
    const a = await u.anfang();
    await u.abrufVerbinden();
    const zahlung = await bezahlen(a);
    const { body, headers } = u.falsch.stripeMeldung(zahlung.id);
    const request = new Request("https://kunden.example/api/eingang/zahlung/stripe", { method: "POST", body, headers });
    expect((await u.m.online.empfangeZahlungsmeldung(request, "stripe")).status).toBe(200);
    await vi.waitFor(async () => expect((await stand(a.invoice.id)).open).toBe(0), { timeout: 20_000, interval: 200 });
  });

  it("behält Zahlungen, wenn der Nutzer den Anbieter entfernt", async () => {
    const a = await u.anfang();
    await bezahlen(a);
    await u.m.online.runDueOnlineZahlungen();
    await u.m.online.entferneZugang(ACTOR, "stripe");
    expect(await u.m.online.letzteZahlungen()).toMatchObject([{ nummer: a.invoice.number, status: "bezahlt", betrag: 119_000 }]);
    expect(await u.m.online.onlineZahlungZur(a.invoice.id)).toMatchObject({ eingerichtet: false, zahlungen: [{ status: "bezahlt" }] });
    expect(JSON.stringify(await u.sql`select * from audit_log where table_name = 'openbuch_payment_providers'`)).not.toContain(STRIPE_KEY);
  });
});
