import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { STRIPE_SECRET } from "../../test-zahlungsanbieter.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR } from "../kundenportal/test-portal.ts";
import { stripeSignaturGueltig } from "./stripe.ts";
import { type OnlineUmgebung, onlineUmgebung } from "../kundenportal/test-online.ts";

describe("Unterschrift einer Meldung von Stripe", () => {
  const body = '{"id":"evt_1"}';
  const JETZT = 1_790_000_000_000;
  // Von Hand mit openssl gerechnet: printf '1790000000.{"id":"evt_1"}' | openssl dgst -sha256 -hmac whsec_beispiel
  const V1 = "c380c20c15932c5945c33a2c4b6645ad7e3436aca25285fe6285677511443be8";
  const pruefen = (header: string, text = body, now = JETZT) => stripeSignaturGueltig(header, text, "whsec_beispiel", now);

  it("gilt nur für den Rohtext, das Geheimnis und fünf Minuten", () => {
    expect(pruefen(`t=1790000000,v1=${V1}`)).toBe(true);
    expect(pruefen(`t=1790000000,v1=${V1}`, `${body} `)).toBe(false);
    expect(stripeSignaturGueltig(`t=1790000000,v1=${V1}`, body, "whsec_anderes", JETZT)).toBe(false);
    expect(pruefen(`t=1790000000,v1=${V1}`, body, JETZT + 299_000)).toBe(true);
    expect(pruefen(`t=1790000000,v1=${V1}`, body, JETZT + 301_000)).toBe(false);
    expect(pruefen(`t=1790000000,v1=${V1}`, body, JETZT - 301_000)).toBe(false);
  });

  it("nimmt beim Wechsel des Geheimnisses eine von mehreren an, aber nie v0 oder verstümmelte", () => {
    expect(pruefen(`t=1790000000,v1=${"0".repeat(64)},v1=${V1}`)).toBe(true);
    for (const header of [
      "",
      "t=1790000000",
      `v1=${V1}`,
      `t=1790000000,v0=${V1}`,
      `t=1790000000,v1=${V1.slice(0, 62)}`,
      `t=1790000000,v1=${V1}00`,
      `t=x,v1=${V1}`,
    ])
      expect(pruefen(header), header).toBe(false);
  });
});

/* Öffentliche Adresse für Meldungen der Anbieter: nimmt nur Unterschriebenes an, verrät nichts und glaubt der Meldung nichts */
describe.skipIf(!testDatabaseUrl)("Meldungen der Zahlungsdienstleister (Postgres)", () => {
  let u: OnlineUmgebung;

  beforeAll(async () => {
    u = await onlineUmgebung();
  });
  afterAll(() => u?.ende());
  beforeEach(() => u.zuruecksetzen());

  const melden = async (provider: string, body: string, headers: Record<string, string> = {}, ip = "203.0.113.7") => {
    const request = new Request(`https://kunden.example/api/eingang/zahlung/${provider}`, {
      method: "POST",
      body,
      headers: { "x-forwarded-for": ip, ...headers },
    });
    const response = await u.m.online.empfangeZahlungsmeldung(request, provider);
    expect(await response.text()).toBe("");
    return response.status;
  };
  const beginnen = (a: Parameters<OnlineUmgebung["beginnen"]>[0], provider: "stripe" | "mollie" | "paypal") => u.beginnen(a, { provider });
  const status = async () => (await u.sql`select status from openbuch_payment_requests order by created_at`).map((r) => r.status as string);

  it("holt nach einer echten Meldung den Stand selbst: Bezahlt ist erst, was Stripe auf die Frage antwortet", async () => {
    await beginnen(await u.anfang(), "stripe");
    const zahlung = u.falsch.letzte();
    const erste = u.falsch.stripeMeldung(zahlung.id);
    expect(await melden("stripe", erste.body, erste.headers)).toBe(200);
    expect(await status()).toEqual(["offen"]);

    u.falsch.setze(zahlung.id, "bezahlt");
    await new Promise((weiter) => setTimeout(weiter, 1_100));
    const zweite = u.falsch.stripeMeldung(zahlung.id);
    expect(await melden("stripe", zweite.body, zweite.headers)).toBe(200);
    expect(await status()).toEqual(["bezahlt"]);
  });

  it("zeigt dem Kunden, der zugleich mit der Meldung zurückkommt, die Zahlung schon als eingegangen", async () => {
    const a = await u.anfang();
    await beginnen(a, "stripe");
    const zahlung = u.falsch.letzte();
    u.falsch.setze(zahlung.id, "bezahlt");
    const vorher = u.falsch.anfragen.length;
    const { body, headers } = u.falsch.stripeMeldung(zahlung.id);
    const [antwort, seite] = await Promise.all([melden("stripe", body, headers), u.m.online.portalZahlung(a.invoice.id)]);
    expect(antwort).toBe(200);
    expect(seite).toMatchObject({ art: "bezahlt", betrag: 119_000 });
    expect(u.falsch.anfragen.length).toBe(vorher + 1);
  });

  it("weist fremde, alte und nicht unterschriebene Meldungen ab, ohne Stripe zu fragen", async () => {
    await beginnen(await u.anfang(), "stripe");
    const { id } = u.falsch.letzte();
    u.falsch.setze(id, "bezahlt");
    const vorher = u.falsch.anfragen.length;
    const { body, headers } = u.falsch.stripeMeldung(id);
    const fremd = u.falsch.stripeMeldung(id, { secret: `${STRIPE_SECRET}x` });
    const alt = u.falsch.stripeMeldung(id, { zeit: Math.floor(Date.now() / 1000) - 400 });
    expect(await melden("stripe", body)).toBe(400);
    expect(await melden("stripe", `${body} `, headers)).toBe(400);
    expect(await melden("stripe", fremd.body, fremd.headers)).toBe(400);
    expect(await melden("stripe", alt.body, alt.headers)).toBe(400);
    expect(await melden("stripe", "x".repeat(600_000), headers)).toBe(413);
    expect(u.falsch.anfragen.length).toBe(vorher);
    expect(await status()).toEqual(["offen"]);
  });

  it("antwortet auf unbekannte Zahlungen und andere Ereignisse gleich", async () => {
    await beginnen(await u.anfang(), "stripe");
    const { id } = u.falsch.letzte();
    const antworten = [u.falsch.stripeMeldung("cs_live_gibtEsNicht"), u.falsch.stripeMeldung(id, { type: "charge.succeeded" }), u.falsch.stripeMeldung(id)];
    for (const { body, headers } of antworten) expect(await melden("stripe", body, headers)).toBe(200);
  });

  it("kennt nur verbundene Anbieter und hat ohne Geheimnis keine Adresse für Stripe", async () => {
    await u.anfang({ provider: null });
    expect(await melden("adyen", "x")).toBe(404);
    expect(await melden("mollie", "id=tr_12345678")).toBe(404);
    await u.m.online.speichereZugang(ACTOR, { provider: "stripe", eingabe: { apiKey: ["rk", "live", "e2eBeispielSchluessel4711"].join("_") } });
    const { body, headers } = u.falsch.stripeMeldung("cs_live_1");
    expect(await melden("stripe", body, headers)).toBe(404);
  });

  it("meldet einen Ausfall als 503, damit der Anbieter es wieder versucht", async () => {
    await beginnen(await u.anfang(), "stripe");
    const { body, headers } = u.falsch.stripeMeldung(u.falsch.letzte().id);
    u.falsch.stoerung = 500;
    expect(await melden("stripe", body, headers)).toBe(503);
    u.falsch.stoerung = null;
    expect(await melden("stripe", body, headers)).toBe(200);
  });

  it("zählt Meldungen je Adresse und bremst eine Flut", async () => {
    await u.anfang({ provider: "mollie" });
    await u.sql`insert into openbuch_portal_attempts (bucket, attempts, window_start) values ('x', 1, now())`.catch(() => undefined);
    const antworten = await Promise.all(Array.from({ length: 310 }, () => melden("mollie", "id=tr_gibtEsNicht")));
    expect(antworten.filter((s) => s === 200)).toHaveLength(300);
    expect(antworten.filter((s) => s === 429)).toHaveLength(10);
    expect(await melden("mollie", "id=tr_gibtEsNicht", {}, "203.0.113.99")).toBe(200);
  });

  it("Mollie: Die Meldung nennt nur die Kennung, den Stand holt OpenBuch", async () => {
    await beginnen(await u.anfang({ provider: "mollie" }), "mollie");
    const { id } = u.falsch.letzte();
    expect(await melden("mollie", "id=../../v2/profiles/me")).toBe(200);
    u.falsch.setze(id, "bezahlt", "ideal");
    expect(await melden("mollie", `id=${id}`)).toBe(200);
    expect(await u.sql`select status, method, booking_ref from openbuch_payment_requests`).toMatchObject([
      { status: "bezahlt", method: "ideal", booking_ref: id },
    ]);
  });

  it("PayPal: prüft die Unterschrift bei PayPal und zieht nach der Zustimmung ein", async () => {
    await beginnen(await u.anfang({ provider: "paypal" }), "paypal");
    const { id, cent } = u.falsch.letzte();
    expect(cent).toBe(119_000);
    u.falsch.setze(id, "zugestimmt");
    const body = JSON.stringify({ event_type: "CHECKOUT.ORDER.APPROVED", resource: { id } });
    const kopf = (sig: string) => ({
      "paypal-auth-algo": "SHA256withRSA",
      "paypal-cert-url": "https://api.paypal.com/cert",
      "paypal-transmission-id": "1",
      "paypal-transmission-sig": sig,
      "paypal-transmission-time": "2026-12-01T00:00:00Z",
    });
    expect(await melden("paypal", body)).toBe(400);
    // Für eine Bestellung, die es hier nicht gibt, fragt OpenBuch PayPal gar nicht erst nach der Unterschrift
    const vorher = u.falsch.anfragen.length;
    const fremd = JSON.stringify({ event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: "5O190127TN364715T" } });
    expect(await melden("paypal", fremd, kopf("falsch"))).toBe(200);
    expect(u.falsch.anfragen.length).toBe(vorher);
    expect(await melden("paypal", body, kopf("falsch"))).toBe(400);
    expect(await status()).toEqual(["offen"]);
    expect(await melden("paypal", body, kopf("echt"))).toBe(200);
    expect(await status()).toEqual(["bezahlt"]);
    expect(u.falsch.anfragen.filter((a) => a.endsWith("/capture"))).toHaveLength(1);
  });
});
