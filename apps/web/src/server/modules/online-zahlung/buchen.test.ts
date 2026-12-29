import { addDays } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STRIPE_KEY } from "../../test-zahlungsanbieter.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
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
    await u.beginnen({ linkId, invoice }, { betrag, offen: 119_000 });
    const zahlung = u.falsch.letzte();
    u.falsch.setze(zahlung.id, "bezahlt");
    return zahlung;
  };
  const stand = async (id: string) => (await u.m.rechnungen.listInvoices("2099-01-01", id)).find((i) => i.id === id)!;
  const seite = (id: string) => u.m.online.portalZahlung(id);
  const karte = async (id: string) => (await u.m.online.onlineZahlungZur(id))!.zahlungen;
  const mahnsperre = async (id: string) => (await u.m.rechnungen.dunningHoldsFor([id], today())).get(id);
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
    expect(await u.m.online.portalZahlung(a.invoice.id)).toMatchObject({ art: "bezahlt", betrag: 119_000, offen: 0 });
    // Auch nach Monaten, solange niemand die Zahlung zugeordnet hat
    expect((await u.m.rechnungen.dunningHoldsFor([a.invoice.id], addDays(today(), 200))).get(a.invoice.id)).toMatchObject({ zahlung: true });
    expect(await karte(a.invoice.id)).toMatchObject([{ status: "bezahlt", methode: "card", wartet: true, fehler: "" }]);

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

  it("hält eine Zahlung, die sich nicht buchen lässt, fest, bis ihr Umsatz zugeordnet ist, und versucht es wieder", async () => {
    const a = await u.anfang({ mehr: { issueDate: addDays(today(), -40), serviceFrom: addDays(today(), -40) } });
    await u.abrufVerbinden();
    await bezahlen(a);
    // Der Kunde hat 190 € auch überwiesen: Für die ganze Online-Zahlung ist auf der Rechnung kein Platz mehr
    await u.ueberweisen(a.invoice.id, 19_000);
    const lauf = await u.m.online.runDueOnlineZahlungen();
    expect(lauf).toMatchObject({ bezahlt: 1, gebucht: 0, fehler: [expect.stringContaining("Online-Zahlung nicht gebucht")] });
    const [zeile] = await karte(a.invoice.id);
    expect(zeile).toMatchObject({ status: "bezahlt", wartet: true });
    expect(zeile!.fehler).not.toBe("");
    expect(await seite(a.invoice.id)).toMatchObject({ art: "bezahlt", betrag: 119_000, offen: 0 });
    await expect(u.beginnen(a, { betrag: 100_000 })).rejects.toThrow(u.m.online.ZahlungVeraltetError);
    expect(await mahnsperre(a.invoice.id)).toMatchObject({ zahlung: true });
    await expect(u.m.rechnungen.dunningDraft(a.invoice.id, today())).rejects.toThrow(/läuft eine Online-Zahlung/);
    // Derselbe Fehler steht nicht jede Stunde neu im Log
    expect(await u.m.online.runDueOnlineZahlungen()).toEqual({ bezahlt: 0, gebucht: 0, fehler: [] });

    const [ueberweisung] = await u.sql`select id from allocations`;
    await u.m.bank.reverseAllocation(ACTOR, ueberweisung!.id as string);
    expect(await u.m.online.runDueOnlineZahlungen()).toEqual({ bezahlt: 0, gebucht: 1, fehler: [] });
    expect(await stand(a.invoice.id)).toMatchObject({ open: 0 });
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: false, fehler: "" }]);
    expect(await mahnsperre(a.invoice.id)).toBeUndefined();
  });

  it("erkennt, wenn der Nutzer den Umsatz nach einem Fehler von Hand zuordnet", async () => {
    const a = await u.anfang();
    await u.abrufVerbinden();
    const zahlung = await bezahlen(a);
    const { umsatz: kennung } = zahlung;
    zahlung.umsatz = "";
    await u.m.online.runDueOnlineZahlungen();
    // Der Kunde überweist danach noch einmal: Die Rechnung ist bezahlt, die Online-Zahlung aber keiner Rechnung zugeordnet
    await u.ueberweisen(a.invoice.id, 119_000);
    zahlung.umsatz = kennung;
    const [verbindung] = await u.sql`select id from psp_connections`;
    await u.m.psp.abrufen("system:stripeabruf", verbindung!.id as string);
    expect((await u.m.online.runDueOnlineZahlungen()).fehler).toHaveLength(1);
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: true }]);
    const zweite = await u.rechnung(a.contact.id);
    const [umsatz] = await u.sql`select m.transaction_id from import_movements m where m.source_event_id = ${zahlung.umsatz} and m.component = 'main'`;
    await u.m.bank.allocate(ACTOR, { kind: "invoice", transactionId: umsatz!.transaction_id as string, invoiceId: zweite.id, amount: 119_000 });
    await u.m.online.onlineZahlungenAufraeumen();
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: false, fehler: "" }]);
  });

  it("lässt bei einer Ratenzahlung über Mollie jede Rate bezahlen, bevor die erste gebucht ist", async () => {
    const a = await u.anfang({ provider: "mollie" });
    const id = a.invoice.id;
    const raten = [
      { dueDate: addDays(today(), 7), amount: 60_000 },
      { dueDate: addDays(today(), 40), amount: 59_000 },
    ];
    await u.m.rechnungen.ratenzahlungVereinbaren(ACTOR, { invoiceId: id, installments: raten }, today());
    expect(await seite(id)).toMatchObject({ art: "moeglich", betrag: 60_000, offen: 119_000, raten: { von: 2, nummern: [1] }, eingegangen: [] });
    const zahle = async (betrag: number, offen: number) => {
      await u.beginnen(a, { provider: "mollie", betrag, offen });
      u.falsch.setze(u.falsch.letzte().id, "bezahlt", "ideal");
      await u.m.online.runDueOnlineZahlungen();
    };
    await zahle(60_000, 119_000);
    expect(await seite(id)).toMatchObject({ art: "moeglich", betrag: 59_000, offen: 59_000, raten: { nummern: [2] }, eingegangen: [{ betrag: 60_000 }] });
    // Ein zweites Fenster zeigt noch die erste Rate und bezahlt nicht versehentlich die nächste
    await expect(u.beginnen(a, { provider: "mollie", betrag: 59_000, offen: 119_000 })).rejects.toThrow(u.m.online.ZahlungVeraltetError);
    await zahle(59_000, 59_000);
    expect(await seite(id)).toMatchObject({ art: "bezahlt", offen: 0 });

    // Die Auszahlung mit der ersten Rate kommt auf dem Bankkonto an: Die Zahlung ist zugeordnet, die zweite wartet weiter
    await u.ueberweisen(id, 60_000);
    await u.m.online.onlineZahlungenAufraeumen();
    expect((await karte(id)).map((z) => [z.betrag, z.wartet])).toEqual([
      [59_000, true],
      [60_000, false],
    ]);
    expect(await seite(id)).toMatchObject({ art: "bezahlt", betrag: 59_000, offen: 0 });

    // Der Nutzer erklärt sie für erledigt: Dann gilt wieder, was die Bücher als offen nennen
    const [zweite] = await karte(id);
    await u.m.online.alsZugeordnetMarkieren(ACTOR, zweite!.id);
    await expect(u.m.online.alsZugeordnetMarkieren(ACTOR, zweite!.id)).rejects.toThrow("schon zugeordnet");
    expect(await mahnsperre(id)).toBeUndefined();
    expect(await seite(id)).toMatchObject({ art: "moeglich", betrag: 59_000, offen: 59_000, eingegangen: [] });
  });

  it("zieht bei PayPal nach der Zustimmung ein und bucht Zahlung und Gebühr", async () => {
    const a = await u.anfang({ provider: "paypal" });
    await u.abrufVerbinden("paypal");
    await u.beginnen(a, { provider: "paypal" });
    u.falsch.setze(u.falsch.letzte().id, "zugestimmt");
    // Der Kunde kommt zurück: Die Seite fragt nach, OpenBuch zieht ein und bucht danach von selbst
    expect(await seite(a.invoice.id)).toMatchObject({ art: "bezahlt", betrag: 119_000 });
    await vi.waitFor(async () => expect(await karte(a.invoice.id)).toMatchObject([{ status: "bezahlt", methode: "paypal", wartet: false }]), {
      timeout: 40_000,
      interval: 200,
    });
    expect(await stand(a.invoice.id)).toMatchObject({ open: 0, listStatus: "bezahlt" });
    const umsaetze = await u.sql`select amount from bank_transactions order by amount desc`;
    expect(umsaetze.map((t) => Number(t.amount))).toEqual([119_000, -1_810]);
  });

  it("öffnet die Rechnung wieder, wenn eine ungebuchte Zahlung ganz erstattet oder zurückgebucht ist, und zeigt eine teilweise Erstattung", async () => {
    const a = await u.anfang();
    const { id } = await bezahlen(a);
    await u.m.online.runDueOnlineZahlungen();
    u.falsch.erstatte(id, 19_000);
    await u.m.online.runDueOnlineZahlungen();
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: true, erstattet: 19_000 }]);
    expect(await seite(a.invoice.id)).toMatchObject({ art: "bezahlt", offen: 0 });
    u.falsch.erstatte(id, 0, true);
    await u.m.online.runDueOnlineZahlungen();
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: false, erstattet: 119_000 }]);
    expect(await mahnsperre(a.invoice.id)).toBeUndefined();
    expect(await seite(a.invoice.id)).toMatchObject({ art: "moeglich", betrag: 119_000, eingegangen: [] });
  });

  it.each(["mollie", "paypal"] as const)("erkennt eine Erstattung auch bei %s", async (provider) => {
    const a = await u.anfang({ provider });
    await u.beginnen(a, { provider });
    const { id } = u.falsch.letzte();
    u.falsch.setze(id, "bezahlt", provider);
    await u.m.online.runDueOnlineZahlungen();
    u.falsch.erstatte(id, 119_000);
    await u.m.online.runDueOnlineZahlungen();
    expect(await karte(a.invoice.id)).toMatchObject([{ wartet: false, erstattet: 119_000 }]);
  });

  it("nimmt eine Zahlung noch an, die der Kunde auf einer ersetzten Seite abschließt", async () => {
    const a = await u.anfang({ provider: "mollie" });
    await u.verbinden();
    const beginnen = (provider: "mollie" | "stripe") => u.beginnen(a, { provider });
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

  it("zählt eine Zahlung in Bearbeitung auf einer ersetzten Seite und schließt die andere", async () => {
    const a = await u.anfang({ provider: "mollie" });
    await u.verbinden();
    await u.beginnen(a, { provider: "mollie" });
    const alt = u.falsch.letzte();
    await u.beginnen(a);
    const neu = u.falsch.letzte();
    u.falsch.setze(alt.id, "unterwegs", "banktransfer");
    expect(await seite(a.invoice.id)).toMatchObject({ art: "in_bearbeitung", betrag: 119_000 });
    await vi.waitFor(() => expect(neu.zustand).toBe("zu"), { timeout: 20_000, interval: 100 });
    await expect(u.beginnen(a)).rejects.toThrow(u.m.online.ZahlungVeraltetError);
    expect(await mahnsperre(a.invoice.id)).toMatchObject({ zahlung: true });
    u.falsch.setze(alt.id, "bezahlt", "banktransfer");
    expect(await u.m.online.runDueOnlineZahlungen()).toMatchObject({ bezahlt: 1 });
  });

  it("schließt die offene Seite, sobald die Rechnung storniert oder überwiesen ist, und behält eine Zahlung, die schneller war", async () => {
    const a = await u.anfang();
    const zeile = async (id: string) => (await u.sql`select status, settled from openbuch_payment_requests where invoice_id = ${id}`)[0];
    await u.beginnen(a);
    const offen = u.falsch.letzte();
    await u.m.online.onlineZahlungenAufraeumen();
    expect(offen.zustand).toBe("offen");
    await u.ueberweisen(a.invoice.id, 119_000);
    await u.m.online.onlineZahlungenAufraeumen();
    expect(offen.zustand).toBe("zu");
    expect(await zeile(a.invoice.id)).toMatchObject({ status: "abgelaufen", settled: true });

    for (const bezahlt of [false, true]) {
      const { id } = await u.rechnung(a.contact.id);
      await u.beginnen({ invoice: { id }, linkId: a.linkId });
      const zahlung = u.falsch.letzte();
      if (bezahlt) u.falsch.setze(zahlung.id, "bezahlt");
      await u.m.rechnungen.cancelInvoice(ACTOR, id, today());
      await u.m.online.onlineZahlungenAufraeumen();
      expect(zahlung.zustand).toBe(bezahlt ? "bezahlt" : "zu");
      expect(await zeile(id)).toMatchObject({ status: bezahlt ? "bezahlt" : "abgelaufen" });
    }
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
