import { describe, expect, it } from "vitest";
import { shopHttp } from "./http.ts";
import { epagesClient, shopifyClient, shopifyPaymentsClient, shopwareClient, wooCommerceClient } from "./index.ts";
import { type Testbestellung, type Testshop, TESTSCHLUESSEL, testshop } from "./testshop.ts";
import type { ShopClient } from "./types.ts";

const { schluessel, geheimnis, clientId, clientSecret, token, zugangsId, schluesselSicher, epages } = TESTSCHLUESSEL;
const warten = { sleep: async () => {} };
const alsFetch = (shop: Testshop) => testshop(shop) as unknown as typeof fetch;

const woo = (shop: Testshop, zugang = { schluessel, geheimnis }) =>
  wooCommerceClient({ adresse: "https://shop.example/laden", ...zugang }, { fetch: alsFetch(shop), ...warten });
const shopify = (shop: Testshop) => shopifyClient({ shop: "test.myshopify.com", clientId, clientSecret }, { fetch: alsFetch(shop), ...warten });
const shopware = (shop: Testshop) =>
  shopwareClient({ adresse: "https://shop.example", zugangsId, schluessel: schluesselSicher }, { fetch: alsFetch(shop), ...warten });
const ausEpages = (shop: Testshop) =>
  epagesClient({ adresse: "https://shop.example/rs/shops/Kaffeeladen", token: epages }, { fetch: alsFetch(shop), ...warten });
const jeder: [string, (shop: Testshop) => ShopClient][] = [
  ["WooCommerce", woo],
  ["Shopify", shopify],
  ["Shopware", shopware],
  ["ePages", ausEpages],
];

const bestellung = (angaben: Partial<Testbestellung> = {}): Testbestellung => ({
  id: 1001,
  nummer: "1001",
  bestellt: "2026-11-30T23:30:00Z",
  geaendert: "2026-12-03T09:00:00Z",
  bezahlt: "2026-11-30T23:31:00Z",
  verschickt: "2026-12-02T08:00:00Z",
  positionen: [
    { name: "Kaffee 1 kg", brutto: 1999, satz: 7 },
    { name: "Tasse", brutto: 1490, satz: 19, menge: 2 },
    { name: "DHL Paket", brutto: 490, satz: 19, art: "versand" },
  ],
  ...angaben,
});

const alle = async (client: ShopClient, seit = "2026-12-01T00:00:00.000Z") => (await client.seite(seit)).bestellungen;

describe.each(jeder)("Bestellungen aus %s", (name, client) => {
  it("liest Positionen mit Brutto und Satz, den deutschen Tag und den Kunden", async () => {
    const [b] = await alle(client({ bestellungen: [bestellung({ kunde: { land: "FR", firma: "Café SARL", ustId: "FR 40 303 265 045" } })] }));
    expect(b).toMatchObject({
      id: "1001",
      nummer: "1001",
      brutto: 3979,
      waehrung: "EUR",
      bestelltAm: "2026-12-01",
      bezahltAm: "2026-12-01",
      geliefertAm: "2026-12-02",
      storniert: false,
      ustId: "FR40303265045",
      rechnung: { name: "Erika Muster", firma: "Café SARL", land: "FR" },
    });
    expect(b!.positionen.map(({ art, menge, brutto, satz }) => ({ art, menge, brutto, satz }))).toEqual([
      { art: "artikel", menge: 1, brutto: 1999, satz: 700 },
      { art: "artikel", menge: 2, brutto: 1490, satz: 1900 },
      { art: "versand", menge: 1, brutto: 490, satz: 1900 },
    ]);
  });

  it("nennt je Erstattung die Beträge nach Satz, ohne Angabe nur bei einem einzigen Satz", async () => {
    const mitPosition = bestellung({ erstattungen: [{ id: 5, am: "2026-12-05T10:00:00Z", brutto: 1999, grund: "Defekt", positionen: [0] }] });
    const nurBetrag = bestellung({ id: 1002, nummer: "1002", erstattungen: [{ id: 6, am: "2026-12-05T10:00:00Z", brutto: 500 }] });
    const einSatz = bestellung({
      id: 1003,
      nummer: "1003",
      positionen: [{ name: "Tasse", brutto: 1490, satz: 19 }],
      erstattungen: [{ id: 7, am: "2026-12-05T10:00:00Z", brutto: 500 }],
    });
    const [a, b, c] = await alle(client({ bestellungen: [mitPosition, nurBetrag, einSatz] }));
    // ePages erstattet mit einer Gutschrift und nennt ihre Nummer
    const nennt = name === "ePages" ? { id: "gutschrift-5", grund: "Gutschrift 5" } : { id: "5", grund: "Defekt" };
    expect(a!.erstattungen).toEqual([{ ...nennt, datum: "2026-12-05", brutto: 1999, teile: [{ satz: 700, brutto: 1999 }] }]);
    expect(b!.erstattungen[0]!.teile).toBeNull();
    expect(c!.erstattungen[0]!.teile).toEqual([{ satz: 1900, brutto: 500 }]);
  });

  it("gibt einen Cent Rundung der größten Position und lässt eine echte Abweichung stehen", async () => {
    const [cent, fehlt] = await alle(client({ bestellungen: [bestellung({ brutto: 3980 }), bestellung({ id: 1002, brutto: 4500 })] }));
    expect(cent!.positionen[0]!.brutto).toBe(2000);
    expect(fehlt!.positionen.reduce((s, p) => s + p.brutto, 0)).toBe(3979);
  });

  it("unterscheidet unbezahlte und stornierte Bestellungen", async () => {
    const [offen, storniert] = await alle(
      client({ bestellungen: [bestellung({ bezahlt: undefined, verschickt: undefined }), bestellung({ id: 1002, storniert: true })] }),
    );
    expect(offen!.bezahltAm).toBeNull();
    // Das Geld war da: Ohne den Tag der Zahlung verschwände die Bestellung, statt gemeldet zu werden
    expect(storniert).toMatchObject({ storniert: true, bezahltAm: "2026-12-01" });
  });
});

describe("Abruf", () => {
  it("holt bei WooCommerce Seite für Seite, auch wenn eine ganze Seite in derselben Sekunde geändert wurde", async () => {
    const bestellungen = Array.from({ length: 120 }, (_, i) =>
      bestellung({ id: 2000 + i, nummer: String(2000 + i), geaendert: i < 70 ? "2026-12-03T09:00:00Z" : "2026-12-04T09:00:00Z" }),
    );
    const client = woo({ bestellungen });
    const erste = await client.seite("2026-12-03T09:00:00.000Z");
    expect(erste).toMatchObject({ weitere: true, bis: "2026-12-04T09:00:00Z" });
    const zweite = await client.seite(erste.bis!);
    expect(new Set([...erste.bestellungen, ...zweite.bestellungen].map((b) => b.id)).size).toBe(120);
    expect(zweite.weitere).toBe(false);
  });

  it("prüft den Zugang und nennt fehlende Rechte", async () => {
    await expect(woo({ bestellungen: [] }).pruefen()).resolves.toMatchObject({ name: "Testshop" });
    await expect(woo({ bestellungen: [] }, { schluessel: "ck_falsch", geheimnis }).pruefen()).rejects.toThrow(
      "Der Shop lehnt den Zugang ab: Sie dürfen diese Ressource nicht einsehen.",
    );
    await expect(shopify({ bestellungen: [], rechte: ["read_products"] }).pruefen()).rejects.toThrow("read_orders");
    await expect(shopify({ bestellungen: [] }).pruefen()).resolves.toMatchObject({ hinweise: [expect.stringContaining("60 Tage")] });
  });

  it("liest Shopify auch ohne Freigabe der Kundendaten", async () => {
    const [b] = await alle(shopify({ bestellungen: [bestellung()], kundendaten: false }));
    expect(b).toMatchObject({ brutto: 3979, email: "", rechnung: { name: "", land: "" }, lieferung: null });
  });

  it("nennt bei Shopify, was mit einem Gutschein bezahlt ist", async () => {
    const [teil, ohne] = await alle(shopify({ bestellungen: [bestellung({ mitGutschein: 1000 }), bestellung({ id: 1002 })] }));
    expect([teil!.mitGutschein, ohne!.mitGutschein]).toEqual([1000, 0]);
  });

  it("nimmt bei Shopify nur Adressen auf myshopify.com", () => {
    expect(() => shopifyClient({ shop: "169.254.169.254", token })).toThrow(".myshopify.com");
  });

  it("wiederholt bei Überlast, folgt keiner Weiterleitung und begrenzt die Antwort", async () => {
    const antworten = [
      new Response("", { status: 429, headers: { "retry-after": "1" } }),
      new Response("", { status: 302, headers: { location: "http://169.254.169.254/" } }),
    ];
    const pausen: number[] = [];
    const json = shopHttp({ fetch: (async () => antworten.shift()!) as unknown as typeof fetch, sleep: async (ms) => void pausen.push(ms) });
    const { z } = await import("zod");
    await expect(json("https://shop.example", {}, z.unknown())).rejects.toThrow("leitet auf eine andere Adresse weiter");
    expect(pausen).toEqual([1000]);
    const gross = shopHttp({ fetch: (async () => new Response(new Uint8Array(33 * 1024 * 1024))) as unknown as typeof fetch, ...warten });
    await expect(gross("https://shop.example", {}, z.unknown())).rejects.toThrow("zu groß");
  });
});

it("liest das Guthaben von Shopify Payments nur im Fenster", async () => {
  const guthaben = [
    { id: 1, art: "CHARGE", am: "2026-12-01T10:00:00Z", brutto: 3979, gebuehr: 100, bestellung: 1001 },
    { id: 2, art: "TRANSFER", am: "2026-12-20T10:00:00Z", brutto: -3879, gebuehr: 0, auszahlung: 9 },
  ];
  const client = shopifyPaymentsClient({ shop: "test.myshopify.com", token }, { fetch: alsFetch({ bestellungen: [bestellung()], guthaben }), ...warten });
  await expect(client.konto()).resolves.toEqual({ id: "77", name: "Testshop" });
  expect((await client.bewegungen("2026-12-01", "2026-12-10")).map((t) => t.type)).toEqual(["CHARGE"]);
});
