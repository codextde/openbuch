import { describe, expect, it } from "vitest";
import { z } from "zod";
import { shopHttp } from "./http.ts";
import { type ShopBestellung, shopifyClient, shopifyPaymentsClient, wooCommerceClient } from "./index.ts";
import { TESTSCHLUESSEL } from "./testshop.ts";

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
