import { addDays } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { type OnlineUmgebung, onlineUmgebung } from "./test-online.ts";
import { ACTOR, anfrage, cookie, PLZ } from "./test-portal.ts";

const BETRAG = { provider: "stripe", betrag: 119_000, offen: 119_000 };

/* Online bezahlen vom Kundenlink aus: nur nach dem Öffnen, nur zum gezeigten Betrag; Link in der E-Mail und auf dem Blatt */
describe.skipIf(!testDatabaseUrl)("Kundenportal: Bezahlen (Postgres)", () => {
  let u: OnlineUmgebung;

  beforeAll(async () => {
    u = await onlineUmgebung();
  });
  afterAll(() => u?.ende());
  beforeEach(() => u.zuruecksetzen());

  const bezahlen = (token: string, cookies: string[], daten: unknown) =>
    u.m.portal.portalAnfrage(
      new Request("https://kunden.example/api/k/x/bezahlen", {
        method: "POST",
        body: JSON.stringify(daten),
        headers: { "content-type": "application/json", origin: "https://kunden.example", cookie: cookies.map((c) => c.split(";")[0]).join("; ") },
      }),
      token,
      u.m.portal.zahlungSchema,
      ({ link, daten: eingabe }) => u.m.portal.portalBezahlen(link, eingabe),
    );
  const oeffnen = async (token: string) => {
    expect((await u.m.portal.linkOeffnen(anfrage(), token, PLZ)).art).toBe("offen");
    return u.m.portal.freigabeCookies(token, true);
  };

  it("zeigt den Betrag erst nach der Postleitzahl und führt zur Seite des Anbieters", async () => {
    const { token, invoice } = await u.anfang();
    expect(JSON.stringify(await u.m.portal.portalSeite(new Headers(), token))).not.toContain("119000");
    const ohne = await bezahlen(token, [], BETRAG);
    expect([ohne.status, await ohne.json()]).toMatchObject([403, { fehler: "zugang" }]);
    expect(u.falsch.zahlungen.size).toBe(0);

    const cookies = await oeffnen(token);
    expect(await u.m.portal.portalSeite(cookie(cookies), token)).toMatchObject({
      art: "offen",
      ansicht: { zahlung: { art: "moeglich", betrag: 119_000, anbieter: [{ provider: "stripe", name: "Stripe", methods: ["card", "sepa_debit", "klarna"] }] } },
    });
    const antwort = await bezahlen(token, cookies, BETRAG);
    expect(await antwort.json()).toEqual({ url: `${u.falsch.url}/bezahlen/${u.falsch.letzte().id}` });
    expect(u.falsch.letzte().angaben.rechnung_id).toBe(invoice.id);
  });

  it("lehnt falsche Beträge, unbekannte Anbieter und andere Angaben ab, ohne eine Zahlung anzulegen", async () => {
    const { token } = await u.anfang();
    const cookies = await oeffnen(token);
    const veraltet = await bezahlen(token, cookies, { ...BETRAG, betrag: 1_000 });
    expect([veraltet.status, await veraltet.json()]).toMatchObject([409, { fehler: "veraltet" }]);
    expect((await bezahlen(token, cookies, { ...BETRAG, provider: "paypal" })).status).toBe(409);
    // Eine Seite, die vor einer anderen Zahlung geladen wurde, zeigt einen anderen Rest
    expect((await bezahlen(token, cookies, { ...BETRAG, offen: 200_000 })).status).toBe(409);
    for (const daten of [{ ...BETRAG, provider: "bar" }, { provider: "stripe" }, { ...BETRAG, betrag: -1 }, { ...BETRAG, betrag: 1.5 }])
      expect((await bezahlen(token, cookies, daten)).status, JSON.stringify(daten)).toBe(400);
    expect(u.falsch.zahlungen.size).toBe(0);
  });

  it("nennt dem Kunden bei einer Störung keine Einzelheiten", async () => {
    const { token } = await u.anfang();
    const cookies = await oeffnen(token);
    u.falsch.stoerung = 401;
    const antwort = await bezahlen(token, cookies, BETRAG);
    expect(antwort.status).toBeGreaterThanOrEqual(400);
    expect(await antwort.text()).not.toMatch(/Stripe|401|Störung/);
  });

  it("zeigt eine Lastschrift als unterwegs und eine online bezahlte Rechnung sofort als bezahlt", async () => {
    const { token } = await u.anfang();
    const cookies = await oeffnen(token);
    await bezahlen(token, cookies, BETRAG);
    u.falsch.setze(u.falsch.letzte().id, "unterwegs", "sepa_debit");
    expect(await u.m.portal.portalSeite(cookie(cookies), token)).toMatchObject({
      ansicht: { beleg: { status: "unterwegs", offen: 119_000 }, zahlung: { art: "in_bearbeitung", betrag: 119_000 } },
    });
    u.falsch.setze(u.falsch.letzte().id, "bezahlt");
    await u.m.online.runDueOnlineZahlungen();
    expect(await u.m.portal.portalSeite(cookie(cookies), token)).toMatchObject({
      ansicht: { beleg: { status: "bezahlt", offen: null }, zahlung: { art: "bezahlt", betrag: 119_000, offen: 0 } },
    });
  });

  it("verlangt einen Sicherheitseinbehalt erst an seinem Tag und führt ihn bis dahin für sich auf", async () => {
    const ENDE = addDays(today(), 1_826);
    const { token, invoice } = await u.anfang({ mehr: { extras: { retentionPercent: 500, retentionDue: ENDE } } });
    const einbehalt = { betrag: 5_950, faellig: ENDE };
    const cookies = await oeffnen(token);
    const seite = () => u.m.portal.portalSeite(cookie(cookies), token);
    expect(await seite()).toMatchObject({
      ansicht: { beleg: { betrag: 119_000, offen: 113_050, frist: invoice.dueDate, einbehalt }, zahlung: { art: "moeglich", betrag: 113_050, raten: null } },
    });

    expect((await bezahlen(token, cookies, { ...BETRAG, betrag: 113_050 })).status).toBe(200);
    u.falsch.setze(u.falsch.letzte().id, "bezahlt");
    await u.m.online.runDueOnlineZahlungen();
    expect(await seite()).toMatchObject({
      ansicht: { beleg: { status: "teilbezahlt", offen: null, einbehalt }, zahlung: { art: "bezahlt", betrag: 113_050 } },
    });
    // Früher fällig gestellt: Jetzt zahlt der Kunde auch den Rest
    await u.sql`insert into openbuch_retention_releases (id, released_on) values (${invoice.id}, ${today()})`;
    expect(await seite()).toMatchObject({ ansicht: { beleg: { offen: 5_950, einbehalt: null }, zahlung: { art: "moeglich", betrag: 5_950 } } });
  });

  it("schreibt in die E-Mail, dass der Kunde online bezahlen kann, und setzt für {zahlungslink} den Kundenlink ein", async () => {
    const { invoice, contact } = await u.anfang();
    await u.m.links.savePortalSettings(ACTOR, {
      active: true,
      baseUrl: "https://kunden.example",
      linkInMails: true,
      validDays: 90,
      imprintUrl: "",
      privacyUrl: "",
    });
    const entwurf = await u.m.rechnungen.invoiceMailDraft(invoice.id);
    expect(entwurf.body).toContain("Hier können Sie die Rechnung online ansehen und bezahlen:\n{kundenlink}");
    const bezahlt = await u.rechnung(contact.id, { paymentMethod: "bereits_bezahlt", paidOn: today(), paidVia: "Bar" });
    expect((await u.m.rechnungen.invoiceMailDraft(bezahlt.id)).body).toContain("Hier können Sie den Beleg online ansehen:\n{kundenlink}");

    await u.sql`update mail_settings set templates = '{"rechnung:de": {"subject": "Rechnung {nummer}", "body": "Bezahlen: {zahlungslink}"}}'::jsonb`;
    expect((await u.m.rechnungen.invoiceMailDraft(invoice.id)).body).toBe("Bezahlen: {kundenlink}");
  });

  it("druckt auf Wunsch einen Link zum Bezahlen, der bis nach der Fälligkeit und mindestens ein Jahr gilt", async () => {
    const { contact, invoice } = await u.anfang();
    const gedruckt = async (id: string) => (await u.m.links.linksFor("rechnung", [id])).filter((l) => l.origin === "beleg");
    expect(await gedruckt(invoice.id)).toEqual([]);
    await u.m.links.savePaymentSettings(ACTOR, { byDefault: true, printCode: true });
    const mit = await u.rechnung(contact.id);
    const [link] = await gedruckt(mit.id);
    expect(link!.expiresAt.getTime()).toBeGreaterThan(Date.parse(addDays(today(), 364)));
    expect(await u.sql`select created_by from openbuch_document_links where id = ${link!.id}`).toMatchObject([{ created_by: ACTOR }]);
    // Das Token steht nur auf dem Blatt
    expect(JSON.stringify(await u.sql`select * from audit_log where table_name = 'openbuch_document_links'`)).not.toContain("/k/");
    const bezahlt = await u.rechnung(contact.id, { paymentMethod: "bereits_bezahlt", paidOn: today(), paidVia: "Bar" });
    expect(await gedruckt(bezahlt.id)).toEqual([]);
  });
});
