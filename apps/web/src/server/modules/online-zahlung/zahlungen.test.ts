import { addDays } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR } from "../kundenportal/test-portal.ts";
import { type OnlineUmgebung, onlineUmgebung } from "../kundenportal/test-online.ts";

/* Online bezahlen mit Stripe gegen eine nachgebaute API: beginnen, fortsetzen, ersetzen, Betrag, Sperren, Lastschrift */
describe.skipIf(!testDatabaseUrl)("Online-Zahlung (Postgres)", () => {
  let u: OnlineUmgebung;

  beforeAll(async () => {
    u = await onlineUmgebung();
  });
  afterAll(() => u?.ende());
  beforeEach(() => u.zuruecksetzen());

  const beginnen = (a: Parameters<OnlineUmgebung["beginnen"]>[0], betrag = 119_000, offen = betrag) => u.beginnen(a, { betrag, offen });
  const angelegt = () => u.falsch.anfragen.filter((a) => a === "POST /v1/checkout/sessions").length;
  const seite = (id: string) => u.m.online.portalZahlung(id);
  const zeilen = () => u.sql`select status, settled, amount, discount, provider_ref, method, failure from openbuch_payment_requests order by created_at`;

  it("prüft den Zugang, zeigt Konto und aktive Zahlungsarten und gibt den Schlüssel nicht heraus", async () => {
    await u.anfang();
    const [stripe, mollie] = await u.m.online.anbieterUebersicht();
    expect(stripe).toMatchObject({
      provider: "stripe",
      verbindung: {
        accountId: "acct_1E2eBeispiel",
        accountName: "Musterfirma",
        keyHint: "4711",
        methods: ["card", "sepa_debit", "klarna"],
        notes: [],
        meldungen: true,
        abruf: false,
      },
    });
    expect(mollie!.verbindung).toBeNull();
    expect(JSON.stringify(stripe)).not.toContain("e2eBeispielSchluessel");
    const [row] = await u.sql`select encode(ciphertext, 'escape') as c from openbuch_payment_providers`;
    expect(row!.c).not.toContain("4711");
  });

  it("nimmt keinen Schlüssel an, den Stripe ablehnt, der zum Testmodus gehört oder keine Zahlung anlegen darf", async () => {
    await u.anfang({ provider: null });
    const speichern = (apiKey: string) => u.m.online.speichereZugang(ACTOR, { provider: "stripe", eingabe: { apiKey } });
    const falsch = ["rk", "live", "ganzAndererSchluessel"].join("_");
    const fehler: Error = await speichern(falsch).then(
      () => new Error("angenommen"),
      (e: Error) => e,
    );
    expect(fehler.message).toMatch(/Stripe lehnt ab \(401\)/);
    expect(fehler.message).not.toContain(falsch);
    await expect(speichern(["rk", "test", "e2eBeispielSchluessel4711"].join("_"))).rejects.toThrow(/Testmodus/);
    await expect(speichern("pk_live_abcdefghijk")).rejects.toThrow(/kein API-Schlüssel/);
    u.falsch.verboten.add("/v1/checkout/sessions");
    await expect(u.verbinden()).rejects.toThrow(/Checkout Sessions/);
    expect(await u.sql`select 1 from openbuch_payment_providers`).toHaveLength(0);
  });

  it("legt eine Zahlung über den offenen Betrag an und nennt Stripe die Rechnung, aber nicht den Kundenlink", async () => {
    const a = await u.anfang();
    expect(await seite(a.invoice.id)).toMatchObject({ art: "moeglich", betrag: 119_000, skonto: null, raten: null, gescheitert: false });
    const url = await beginnen(a);
    const zahlung = u.falsch.letzte();
    expect(url).toBe(`${u.falsch.url}/bezahlen/${zahlung.id}`);
    expect(zahlung).toMatchObject({
      cent: 119_000,
      beschreibung: `Rechnung ${a.invoice.number}`,
      zurueck: "https://kunden.example/k/zurueck",
      angaben: { rechnung: a.invoice.number, rechnung_id: a.invoice.id },
    });
    expect(JSON.stringify(zahlung)).not.toContain(a.token);
    expect(await zeilen()).toMatchObject([{ status: "offen", settled: false, amount: 119_000, provider_ref: zahlung.id }]);
  });

  it("setzt eine begonnene Zahlung fort, auch bei zwei Klicks zugleich", async () => {
    const a = await u.anfang();
    const urls = await Promise.all([beginnen(a), beginnen(a), beginnen(a)]);
    urls.push(await beginnen(a));
    expect(new Set(urls).size).toBe(1);
    expect(u.falsch.zahlungen.size).toBe(1);
    expect(await zeilen()).toHaveLength(1);
  });

  it("legt nach einem Ausfall mit derselben Kennung an und zeigt den Fehler in den Einstellungen", async () => {
    const a = await u.anfang();
    u.falsch.stoerung = 503;
    await expect(beginnen(a)).rejects.toThrow(/Stripe lehnt ab \(503\)/);
    expect((await u.m.online.anbieterUebersicht())[0]!.verbindung!.lastError).toMatch(/503/);
    u.falsch.stoerung = null;
    await beginnen(a);
    expect(await zeilen()).toMatchObject([{ status: "offen" }]);
    await u.m.online.pruefeZugang(ACTOR, "stripe");
    expect((await u.m.online.anbieterUebersicht())[0]!.verbindung!.lastError).toBe("");
  });

  it("lehnt einen anderen Betrag ab als den, der zu zahlen ist", async () => {
    const a = await u.anfang();
    await expect(beginnen(a, 100)).rejects.toThrow(u.m.online.ZahlungVeraltetError);
    expect(angelegt()).toBe(0);
  });

  it("ersetzt eine offene Zahlung, wenn inzwischen ein Teil überwiesen ist", async () => {
    const a = await u.anfang();
    await beginnen(a);
    const erste = u.falsch.letzte();
    await u.ueberweisen(a.invoice.id, 19_000);
    expect(await seite(a.invoice.id)).toMatchObject({ art: "moeglich", betrag: 100_000 });
    await beginnen(a, 100_000);
    expect(erste.zustand).toBe("zu");
    expect(await zeilen()).toMatchObject([
      { status: "abgelaufen", settled: true, amount: 119_000 },
      { status: "offen", amount: 100_000 },
    ]);
  });

  it("zieht Skonto bis zum letzten Tag ab, danach nicht mehr", async () => {
    const a = await u.anfang({ mehr: { skonto: [{ days: 7, percent: 200 }] } });
    expect(await seite(a.invoice.id)).toMatchObject({ betrag: 116_620, skonto: { abzug: 2_380, bis: addDays(today(), 7) } });
    await beginnen(a, 116_620, 119_000);
    expect(await zeilen()).toMatchObject([{ amount: 116_620, discount: 2_380 }]);
    const alt = await u.rechnung(a.contact.id, { issueDate: addDays(today(), -20), serviceFrom: addDays(today(), -20), skonto: [{ days: 7, percent: 200 }] });
    expect(await seite(alt.id)).toMatchObject({ betrag: 119_000, skonto: null });
  });

  it("bietet nichts an ohne Anbieter, bei ausgeschaltetem Portal, abgewählter Rechnung oder anderer Vorgabe", async () => {
    const a = await u.anfang({ provider: null });
    const id = a.invoice.id;
    expect(await seite(id)).toBeNull();
    await u.verbinden();
    expect(await seite(id)).not.toBeNull();

    await u.m.links.setOnlineErlaubt(ACTOR, id, false);
    expect(await seite(id)).toBeNull();
    await expect(beginnen(a)).rejects.toThrow(u.m.online.ZahlungVeraltetError);
    await u.m.links.savePaymentSettings(ACTOR, { byDefault: false, printCode: false });
    await u.m.links.setOnlineErlaubt(ACTOR, id, true);
    expect(await seite(id)).not.toBeNull();
    expect(await seite((await u.rechnung(a.contact.id)).id)).toBeNull();

    await u.m.links.savePortalSettings(ACTOR, { active: false, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
    expect(await seite(id)).toBeNull();
  });

  it("sperrt stornierte, schon bezahlte und zu kleine Rechnungen", async () => {
    const a = await u.anfang();
    const klein = await u.rechnung(a.contact.id, {}, 48);
    expect(await u.m.online.onlineZahlungZur(klein.id)).toMatchObject({ hindernis: { grund: "zu_klein" } });
    expect(await seite(klein.id)).toBeNull();
    const bar = await u.rechnung(a.contact.id, { paymentMethod: "bereits_bezahlt", paidOn: today(), paidVia: "Bar" });
    expect(await u.m.online.onlineZahlungZur(bar.id)).toMatchObject({ hindernis: { grund: "schon_bezahlt" } });
    const storno = await u.m.rechnungen.cancelInvoice(ACTOR, a.invoice.id, today());
    expect(storno).toBeDefined();
    expect(await u.m.online.onlineZahlungZur(a.invoice.id)).toMatchObject({ hindernis: { grund: "storniert" } });
    await expect(beginnen(a)).rejects.toThrow(u.m.online.ZahlungVeraltetError);
  });

  it("zeigt eine Lastschrift als unterwegs, mahnt so lange nicht und bietet nach dem Scheitern neu an", async () => {
    const a = await u.anfang({ mehr: { issueDate: addDays(today(), -40), serviceFrom: addDays(today(), -40) } });
    const id = a.invoice.id;
    await beginnen(a);
    const heute = today();
    const holds = () => u.m.rechnungen.dunningHoldsFor([id], heute);
    expect((await holds()).size).toBe(0);

    u.falsch.setze(u.falsch.letzte().id, "unterwegs", "sepa_debit");
    expect(await seite(id)).toMatchObject({ art: "in_bearbeitung", betrag: 119_000 });
    expect((await holds()).get(id)).toMatchObject({ zahlung: true, reason: "Online-Zahlung in Bearbeitung", until: addDays(heute, 14) });
    await expect(u.m.rechnungen.dunningDraft(id, heute)).rejects.toThrow(/läuft eine Online-Zahlung/);
    await expect(beginnen(a)).rejects.toThrow(u.m.online.ZahlungVeraltetError);

    u.falsch.setze(u.falsch.letzte().id, "gescheitert", "sepa_debit");
    await u.m.online.runDueOnlineZahlungen();
    expect(await zeilen()).toMatchObject([{ status: "fehlgeschlagen", settled: true, method: "sepa_debit", failure: "Das Konto ist nicht gedeckt." }]);
    expect((await holds()).size).toBe(0);
    expect(await seite(id)).toMatchObject({ art: "moeglich", gescheitert: true });
    await beginnen(a);
    expect(u.falsch.zahlungen.size).toBe(2);
  });

  it("fragt nach jedem Weg zum Anbieter neu, auch wenn der Kunde sofort bezahlt", async () => {
    const a = await u.anfang();
    await beginnen(a);
    // Abgebrochen und zurück, gleich noch einmal und diesmal bezahlt
    expect(await seite(a.invoice.id)).toMatchObject({ art: "moeglich" });
    await beginnen(a);
    u.falsch.setze(u.falsch.letzte().id, "bezahlt");
    expect(await seite(a.invoice.id)).toMatchObject({ art: "bezahlt" });
  });

  it("beginnt neu, wenn die Seite von Stripe abgelaufen ist", async () => {
    const a = await u.anfang();
    await beginnen(a);
    u.falsch.setze(u.falsch.letzte().id, "zu");
    await beginnen(a);
    expect(await zeilen()).toMatchObject([{ status: "abgelaufen", settled: true }, { status: "offen" }]);
  });

  it("übernimmt keine Zahlung über einen anderen Betrag", async () => {
    const a = await u.anfang();
    await beginnen(a);
    u.falsch.letzte().cent = 100;
    u.falsch.setze(u.falsch.letzte().id, "bezahlt");
    const { bezahlt, fehler } = await u.m.online.runDueOnlineZahlungen();
    expect(bezahlt).toBe(0);
    expect(fehler).toEqual([expect.stringContaining("anderen Betrag")]);
    expect(await zeilen()).toMatchObject([{ status: "offen" }]);
  });

  it("hält eine Zahlung in der Datenbank fest: Betrag, Rechnung und bezahlt bleiben", async () => {
    const a = await u.anfang();
    await beginnen(a);
    await expect(u.sql`update openbuch_payment_requests set amount = 1000`).rejects.toThrow();
    u.falsch.setze(u.falsch.letzte().id, "bezahlt");
    await u.m.online.runDueOnlineZahlungen();
    await expect(u.sql`update openbuch_payment_requests set status = 'offen', settled = false`).rejects.toThrow();
    await expect(u.sql`delete from openbuch_payment_requests`).rejects.toThrow();
  });
});
