import { describe, expect, it } from "vitest";
import { z } from "zod";
import { rabatteVerteilen } from "./betrag.ts";
import { kopf } from "./epages-schema.ts";
import { gekuerzt } from "./grenzen.ts";
import { shopHttp } from "./http.ts";
import { epagesClient, type ShopBestellung, shopifyClient, shopifyPaymentsClient, type ShopPosition, shopwareClient, wooCommerceClient } from "./index.ts";
import { TESTSCHLUESSEL, testshop } from "./testshop.ts";

/* Ein Shop, der sich falsch verhält, darf weder den Prozess noch die Aufträge der Firma aufhalten */

const warten = { sleep: async () => {} };
/** Bricht einen Abruf ab, der ohne Grenze nie endete */
function zaehlend(antwort: (nr: number, init: RequestInit) => unknown) {
  const stand = { anfragen: 0 };
  const holen = async (_url: string, init: RequestInit) => {
    if (++stand.anfragen > 1000) throw new Error("endlos");
    return Response.json(antwort(stand.anfragen, init));
  };
  return { stand, optionen: { fetch: holen as unknown as typeof fetch, ...warten } };
}
const woo = (optionen: object) => wooCommerceClient({ adresse: "https://shop.example", schluessel: "ck_1", geheimnis: "cs_1" }, optionen);
const zugang = { shop: "test.myshopify.com", token: TESTSCHLUESSEL.token };

const wooSeite = (von: number, geaendert: string) =>
  Array.from({ length: 50 }, (_, i) => ({
    ...{ id: von + i, number: String(von + i), status: "pending", currency: "EUR", total: "0", date_created_gmt: geaendert, date_modified_gmt: geaendert },
    ...{ date_paid_gmt: null, date_completed_gmt: null, payment_method: "", payment_method_title: "", transaction_id: "", billing: {}, shipping: {} },
    ...{ meta_data: [], line_items: [], shipping_lines: [], fee_lines: [], tax_lines: [], refunds: [] },
  }));

describe("Grenzen beim Abruf eines Webshops", () => {
  it("kürzt eine lange Fehlermeldung, bevor es das Markup entfernt", async () => {
    const json = shopHttp({ fetch: (async () => Response.json({ message: "<".repeat(400_000) }, { status: 400 })) as unknown as typeof fetch, ...warten });
    const anfang = performance.now();
    await expect(json("https://shop.example", {}, z.unknown())).rejects.toThrow("HTTP 400");
    expect(performance.now() - anfang).toBeLessThan(10_000);
    const markup = shopHttp({
      fetch: (async () => Response.json({ message: "<b>Nein</b>, so nicht" }, { status: 400 })) as unknown as typeof fetch,
      ...warten,
    });
    await expect(markup("https://shop.example", {}, z.unknown())).rejects.toThrow("HTTP 400: Nein, so nicht");
  });

  it("fragt noch einmal, wenn die Verbindung mitten in der Antwort abbricht, bei einer zu großen nicht", async () => {
    const abgerissen = (status = 200) => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("terminated")) }), { status });
    const abruf = (...antworten: Response[]) => {
      const pausen: number[] = [];
      const json = shopHttp({ fetch: (async () => antworten.shift()!) as unknown as typeof fetch, sleep: async (ms) => void pausen.push(ms) });
      return { pausen, daten: json("https://shop.example", {}, z.unknown()) };
    };
    const zweimal = abruf(abgerissen(), Response.json({ da: true }));
    expect((await zweimal.daten).daten).toEqual({ da: true });
    expect(zweimal.pausen).toEqual([1000]);
    await expect(abruf(...Array.from({ length: 4 }, () => abgerissen())).daten).rejects.toMatchObject({
      name: "ShopApiError",
      message: expect.stringContaining("Der Shop ist nicht erreichbar"),
    });
    await expect(abruf(abgerissen(401)).daten).rejects.toMatchObject({ status: 401, message: "Der Shop lehnt den Zugang ab." });
    const gross = abruf(new Response(new Uint8Array(33 * 1024 * 1024)), Response.json({ da: true }));
    await expect(gross.daten).rejects.toThrow("zu groß");
    expect(gross.pausen).toEqual([]);
  });

  it("hört bei WooCommerce auf, wenn der Shop immer dieselbe Seite schickt", async () => {
    const { stand, optionen } = zaehlend(() => wooSeite(1, "2026-12-01T00:00:00"));
    await expect(woo(optionen).seite("2026-12-01T00:00:00.000Z")).rejects.toThrow("immer wieder dieselben");
    expect(stand.anfragen).toBeLessThan(5);
  });

  it("hört bei WooCommerce auch auf, wenn eine Sekunde nie endet", async () => {
    const { stand, optionen } = zaehlend((nr) => wooSeite(nr * 100, "2026-12-01T00:00:00"));
    await expect(woo(optionen).seite("2026-12-01T00:00:00.000Z")).rejects.toThrow("immer wieder dieselben");
    expect(stand.anfragen).toBeLessThanOrEqual(200);
  });

  it("hört bei Shopify auf: Liste, Artikel einer Bestellung und Guthaben", async () => {
    const weiter = { hasNextPage: true, endCursor: "immer" };
    const liste = zaehlend(() => ({ data: { orders: { nodes: [{ id: "gid://shopify/Order/1", updatedAt: "2026-12-01T00:00:00Z" }], pageInfo: weiter } } }));
    await expect(shopifyClient(zugang, liste.optionen).seite("2026-12-01T00:00:00.000Z")).rejects.toThrow("immer wieder dieselben");
    const geld = { shopMoney: { amount: "1.00" } };
    const bestellung = {
      ...{ id: "gid://shopify/Order/1", name: "#1", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", test: false, currencyCode: "EUR" },
      ...{ taxesIncluded: true, totalPriceSet: geld, customAttributes: [], fulfillments: [], transactions: [], shippingLines: { nodes: [] }, refunds: [] },
      lineItems: { nodes: [], pageInfo: weiter },
    };
    const artikel = zaehlend((_nr, { body }) =>
      String(body).includes("query Bestellungen")
        ? { data: { orders: { nodes: [{ id: bestellung.id, updatedAt: bestellung.updatedAt }], pageInfo: { hasNextPage: false } } } }
        : { data: { order: bestellung } },
    );
    await expect(shopifyClient(zugang, artikel.optionen).seite("2026-12-01T00:00:00.000Z")).rejects.toThrow("immer wieder dieselben");
    const guthaben = zaehlend(() => ({ data: { shopifyPaymentsAccount: { balanceTransactions: { nodes: [], pageInfo: weiter } } } }));
    await expect(shopifyPaymentsClient(zugang, guthaben.optionen).bewegungen("2026-12-01", "2026-12-02")).rejects.toThrow("immer wieder dieselben");
  });

  it("gibt einem Abruf insgesamt höchstens eine Viertelstunde", async () => {
    // let: Uhr des Tests; jede Antwort dauert fast eine Minute
    let uhr = 0;
    const { stand, optionen } = zaehlend((nr) => {
      uhr += 55_000;
      return nr;
    });
    const json = shopHttp({ ...optionen, now: () => uhr });
    const abrufe = async () => {
      for (;;) await json("https://shop.example", {}, z.number());
    };
    await expect(abrufe()).rejects.toThrow("zu langsam");
    expect(stand.anfragen).toBeLessThan(20);
  });
});

describe("Grenzen je Bestellung und Seite", () => {
  const { zugangsId, schluesselSicher, epages } = TESTSCHLUESSEL;
  const geld = { bestellt: "2026-12-02T10:00:00Z", bezahlt: "2026-12-02T10:05:00Z", geaendert: "2026-12-03T09:00:00Z" };
  const SEIT = "2026-12-01T00:00:00.000Z";
  const JETZT = () => Date.parse("2026-12-31T00:00:00Z");
  type Abruf = (url: string, init: RequestInit) => Promise<Response>;
  const shopware = (holen: Abruf) =>
    shopwareClient(
      { adresse: "https://shop.example", zugangsId, schluessel: schluesselSicher },
      { fetch: holen as unknown as typeof fetch, now: JETZT, ...warten },
    );
  const epagesShop = (holen: Abruf) =>
    epagesClient({ adresse: "https://shop.example/rs/shops/Kaffeeladen", token: epages }, { fetch: holen as unknown as typeof fetch, now: JETZT, ...warten });
  const tasse = { name: "Tasse", brutto: 1490, satz: 19 };

  it.each([
    ["Shopware", shopware],
    ["ePages", epagesShop],
  ])("nimmt aus %s eine Bestellung mit Unmengen von Zeilen nicht auseinander, die übrigen schon", async (_name, client) => {
    const riesig = { id: 1, ...geld, positionen: Array.from({ length: 1001 }, () => ({ name: "Schraube", brutto: 100, satz: 19 })) };
    const rabatte = Array.from({ length: 1001 }, () => ({ name: "Aktion", brutto: -1, satz: 19, typ: "promotion" }));
    const bestellungen = [riesig, { id: 2, ...geld, positionen: [tasse] }, { id: 3, ...geld, positionen: [{ ...tasse, brutto: 10_000 }, ...rabatte] }];
    const { bestellungen: gelesen } = await client(testshop({ bestellungen })).seite(SEIT);
    const zu = new Map(gelesen.map((b) => [b.id, b]));
    expect(zu.get("1")).toMatchObject({ bezahltAm: "2026-12-02", brutto: 100_100, positionen: [], problem: expect.stringContaining("mehr als 1.000 Zeilen") });
    expect(zu.get("2")).toMatchObject({ positionen: [{ brutto: 1490 }] });
    expect(zu.get("2")!.problem).toBeUndefined();
    if (client === shopware) expect(zu.get("3")!.problem).toContain("mehr als 1.000 Zeilen");
  });

  it("verteilt viele Rabatte auf viele Artikel wie bisher, auch auf gleich aussehende", () => {
    const position = (id: string, brutto: number): ShopPosition => ({
      ...{ id, art: "artikel", bezeichnung: "Schraube", artikelnummer: "", menge: 1, brutto, steuer: 0, satz: 1900, versand: null },
    });
    const artikel = Array.from({ length: 300 }, (_, i) => position(`a${i}`, 100 + (i % 7)));
    const rabatte = Array.from({ length: 30 }, (_, i) => position(`r${i}`, -10 - i));
    const ergebnis = rabatteVerteilen([...artikel, ...rabatte]);
    expect(ergebnis).toHaveLength(300);
    const summe = (liste: readonly ShopPosition[]) => liste.reduce((s, p) => s + p.brutto, 0);
    expect(summe(ergebnis)).toBe(summe(artikel) + summe(rabatte));
    expect(ergebnis.every((p, i) => p.id === `a${i}` && p.brutto > 60)).toBe(true);
  });

  it("nimmt keine Seite mit mehr Einträgen, als es verlangt hat", async () => {
    const kopf = (i: number) => ({ orderId: `b${i}`, currencyId: "EUR", creationDate: "2026-12-02T10:00:00Z" });
    const items = Array.from({ length: 101 }, (_, i) => kopf(i));
    const { stand, optionen } = zaehlend(() => ({ results: 1_000_000_000, items }));
    await expect(epagesShop(optionen.fetch as unknown as Abruf).seite(SEIT)).rejects.toThrow("immer wieder dieselben");
    expect(stand.anfragen).toBe(1);
    const zuViele = zaehlend((nr) =>
      nr === 1 ? { access_token: "t", expires_in: 600 } : { total: 1, data: Array.from({ length: 501 }, (_, i) => ({ id: `b${i}` })) },
    );
    await expect(shopware(zuViele.optionen.fetch as unknown as Abruf).seite(SEIT)).rejects.toThrow("immer wieder dieselben");
    expect(zuViele.stand.anfragen).toBe(3);
  });

  it("behält aus der Liste von ePages nur, was es braucht, und kürzt lange Texte", () => {
    const roh = { orderId: "1", currencyId: "EUR", creationDate: "2026-12-02T10:00:00Z", internalNote: "x".repeat(10_000) };
    expect(Object.keys(kopf.parse(roh)).toSorted()).toEqual(["creationDate", "currencyId", "orderId"]);
    expect(() => kopf.parse({ ...roh, orderId: "x".repeat(201) })).toThrow();
    expect(gekuerzt("ä".repeat(10_000))).toBe("ä".repeat(500));
  });

  it("hört nach 200 MB für eine Seite auf und sagt es", { timeout: 120_000 }, async () => {
    const shop = testshop({ bestellungen: Array.from({ length: 450 }, (_, i) => ({ id: 1000 + i, ...geld, positionen: [tasse] })) });
    const fuellung = "x".repeat(30 * 1024 * 1024);
    const holen: Abruf = async (url, init) => {
      const antwort = await shop(url, init);
      if (!String(init.body).includes("lineItems")) return antwort;
      return Response.json({ ...((await antwort.json()) as object), fuellung });
    };
    await expect(shopware(holen).seite(SEIT)).rejects.toThrow("mehr als 200 MB auf einmal");
  });
});

describe("Wartezeit bei Überlast", () => {
  const SEIT = "2026-12-01T00:00:00.000Z";
  const { schluessel, geheimnis, token, zugangsId, schluesselSicher, epages } = TESTSCHLUESSEL;
  const clients = {
    WooCommerce: (o: object) => wooCommerceClient({ adresse: "https://shop.example", schluessel, geheimnis }, o),
    Shopify: (o: object) => shopifyClient({ shop: "test.myshopify.com", token }, o),
    Shopware: (o: object) => shopwareClient({ adresse: "https://shop.example", zugangsId, schluessel: schluesselSicher }, o),
    ePages: (o: object) => epagesClient({ adresse: "https://shop.example/rs/shops/Kaffeeladen", token: epages }, o),
  };

  // Aus „60“ würde das Jahr 1960 und damit keine Pause, aus „40“ das Jahr 2040 und damit kein zweiter Versuch
  it.each(Object.keys(clients).flatMap((name) => [name, name].map((n, i) => [n as keyof typeof clients, i === 0 ? "60" : "40"] as const)))(
    "liest bei %s Sekunden in x-ratelimit-reset (%s) nicht als Datum",
    async (name, wert) => {
      const pausen: number[] = [];
      const ueberlastet = async () => new Response("", { status: 429, headers: { "x-ratelimit-reset": wert } });
      const client = clients[name]({ fetch: ueberlastet as unknown as typeof fetch, sleep: async (ms: number) => void pausen.push(ms) });
      await expect(client.seite(SEIT)).rejects.toThrow("nimmt gerade keine Anfragen mehr an");
      expect(pausen).toEqual([1000, 2000, 4000]);
    },
  );
});

describe("shopSeiten", () => {
  const seiten = async (naechste: (nr: number) => string, max: number) => {
    const { shopSeiten } = await import("./seiten.ts");
    // let: zählt die Seiten
    let nr = 0;
    const client = {
      pruefen: () => Promise.reject(new Error("nie")),
      seite: async () => ({ bestellungen: [] as ShopBestellung[], bis: naechste(++nr), weitere: true }),
    };
    const gelesen: string[] = [];
    for await (const { bis } of shopSeiten(client, "2026-12-01T00:00:00Z", max)) gelesen.push(bis!);
    return gelesen;
  };

  it("macht nach der letzten erlaubten Seite Schluss und bricht ab, wenn der Stand nicht weiterrückt", async () => {
    const taeglich = (nr: number) => `2026-12-${String(nr + 1).padStart(2, "0")}T00:00:00Z`;
    expect(await seiten(taeglich, 3)).toEqual([taeglich(1), taeglich(2), taeglich(3)]);
    await expect(seiten(() => taeglich(1), 100)).rejects.toThrow("immer wieder dieselben");
    await expect(seiten(() => "gestern", 100)).rejects.toThrow("immer wieder dieselben");
  });
});
