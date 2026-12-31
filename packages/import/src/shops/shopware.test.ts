import { describe, expect, it } from "vitest";
import { shopSeiten, shopwareClient } from "./index.ts";
import { type Testbestellung, type Testshop, TESTSCHLUESSEL, testshop } from "./testshop.ts";
import type { ShopBestellung } from "./types.ts";

/* Was nur Shopware betrifft: Steuer im Nettoshop, Aktionen, Gutschriften, Zustände der Zahlung, Seiten nach Zeit, Token und Rechte */

const { zugangsId, schluesselSicher } = TESTSCHLUESSEL;
const SEIT = "2026-12-01T00:00:00.000Z";
const client = (shop: Testshop, mehr: object = {}) =>
  shopwareClient(
    { adresse: "https://shop.example/", zugangsId, schluessel: schluesselSicher },
    { fetch: testshop(shop) as unknown as typeof fetch, sleep: async () => {}, ...mehr },
  );

const kaffee = { name: "Kaffee", brutto: 1999, satz: 7 };
const tasse = { name: "Tasse", brutto: 1490, satz: 19 };
const versand = { name: "DHL", brutto: 490, satz: 19, art: "versand" as const };
const bestellung = (angaben: Partial<Testbestellung> = {}): Testbestellung => ({
  id: 1,
  bestellt: "2026-12-02T10:00:00Z",
  bezahlt: "2026-12-02T10:05:00Z",
  geaendert: "2026-12-03T09:00:00Z",
  positionen: [kaffee, tasse, versand],
  ...angaben,
});
const eine = async (angaben: Partial<Testbestellung>, shop: Partial<Testshop> = {}): Promise<ShopBestellung> =>
  (await client({ bestellungen: [bestellung(angaben)], ...shop }).seite(SEIT)).bestellungen[0]!;
const kurz = (b: ShopBestellung) => b.positionen.map(({ brutto, satz }) => [brutto, satz]);

describe("Bestellungen aus Shopware", () => {
  it("rechnet im Nettoshop die Steuer dazu und nimmt ohne Steuer 0 %", async () => {
    expect(kurz(await eine({ steuerart: "net" }))).toEqual([
      [1999, 700],
      [1490, 1900],
      [490, 1900],
    ]);
    const ohne = await eine({ steuerart: "tax-free", kunde: { land: "AT", firma: "Café GmbH", ustId: "ATU12345675" }, positionen: [{ ...tasse, satz: 0 }] });
    expect(ohne).toMatchObject({ ustId: "ATU12345675", positionen: [{ brutto: 1490, satz: 0, steuer: 0 }] });
  });

  it("verteilt eine Aktion auf die Artikel mit ihrem Satz, auf den Cent", async () => {
    const teile = [
      { brutto: -200, satz: 7 },
      { brutto: -149, satz: 19 },
    ];
    const b = await eine({
      positionen: [kaffee, tasse, { ...tasse, name: "Löffel", brutto: 333 }, versand, { name: "WINTER10", brutto: -349, satz: 0, typ: "promotion", teile }],
    });
    expect(kurz(b)).toEqual([
      [1799, 700],
      [1368, 1900],
      [306, 1900],
      [490, 1900],
    ]);
    expect(b.brutto).toBe(1999 + 1490 + 333 + 490 - 349);
  });

  it("liest den Tag der Zahlung aus dem Verlauf, nicht den der letzten Änderung", async () => {
    const b = await eine({ bezahlt: "2026-12-04T10:00:00Z", verschickt: "2026-12-05T10:00:00Z", geaendert: "2026-12-09T10:00:00Z" });
    expect(b).toMatchObject({ bezahltAm: "2026-12-04", geliefertAm: "2026-12-05", geaendertAm: "2026-12-09T10:00:00.000+00:00" });
  });

  it("hält eine Gutschrift nach der Zahlung für eine Erstattung, davor für einen Rabatt", async () => {
    const gutschrift = { name: "Delle", brutto: -500, satz: 19, typ: "credit" };
    const danach = await eine({ positionen: [tasse, { ...gutschrift, am: "2026-12-05T10:00:00Z" }] });
    expect(danach).toMatchObject({ brutto: 1490, erstattungen: [{ datum: "2026-12-05", brutto: 500, grund: "Delle", teile: [{ satz: 1900, brutto: 500 }] }] });
    const davor = await eine({ positionen: [tasse, gutschrift] });
    expect(davor).toMatchObject({ brutto: 990, erstattungen: [], positionen: [{ brutto: 990 }] });
  });

  it("nimmt „erstattet“ ohne Betrag als ganz erstattet und meldet „teilweise erstattet“", async () => {
    const erstattungen = [{ id: 9, am: "2026-12-06T10:00:00Z", brutto: 0 }];
    const ganz = await eine({ zustand: "refunded", erstattungen });
    expect(ganz.erstattungen).toEqual([
      {
        id: "rest-t-1",
        datum: "2026-12-06",
        brutto: 3979,
        grund: "",
        teile: [
          { satz: 1900, brutto: 1980 },
          { satz: 700, brutto: 1999 },
        ],
      },
    ]);
    const teil = await eine({ zustand: "refunded_partially", erstattungen });
    expect(teil).toMatchObject({ erstattungen: [], bezahltAm: "2026-12-02", hinweis: expect.stringContaining("den Betrag nennt er nicht") });
    expect(await eine({ zustand: "chargeback" })).toMatchObject({ bezahltAm: null });
  });

  it("sagt je Artikel, ob er verschickt wird", async () => {
    const b = await eine({ positionen: [{ ...tasse, versand: true }, { ...kaffee, versand: false }, tasse] });
    expect(b.positionen.map((p) => p.versand)).toEqual([true, false, null]);
  });
});

describe("Erstattungen aus Shopware", () => {
  const becher = { name: "Becher", brutto: 10_000, satz: 19 };
  const gutschrift = (brutto: number) => ({ name: "Gutschrift", brutto: -brutto, satz: 19, typ: "credit", am: "2026-12-05T10:00:00Z" });
  const rueckzahlung = (brutto: number, mehr: object = {}) => ({ id: 77, am: "2026-12-06T10:00:00Z", brutto, ...mehr });
  const betraege = (b: ShopBestellung) => b.erstattungen.map(({ id, brutto, unklar }) => [id, brutto, unklar ?? false]);

  it("hält eine Gutschrift und die Rückzahlung über denselben Betrag für eine Erstattung", async () => {
    const vorher = await eine({ positionen: [becher, gutschrift(3000)] });
    expect(betraege(vorher)).toEqual([["101", 3000, false]]);
    const nachher = await eine({ positionen: [becher, gutschrift(3000)], erstattungen: [rueckzahlung(3000)] });
    expect(betraege(nachher)).toEqual([["77", 3000, false]]);
    expect(nachher.brutto).toBe(10_000);
  });

  it("nennt neben einer Rückzahlung auch eine Gutschrift über einen anderen Betrag, als unklar", async () => {
    const b = await eine({ positionen: [becher, gutschrift(3000)], erstattungen: [rueckzahlung(2000)] });
    expect(betraege(b)).toEqual([
      ["77", 2000, false],
      ["101", 3000, true],
    ]);
  });

  it("nennt nie mehr als die Bestellung, wenn der Shop „erstattet“ sagt", async () => {
    // Nur der Zustand, danach eine Gutschrift über alles, damit es einen Beleg gibt
    const nurZustand = { zustand: "refunded" as const, erstattungen: [rueckzahlung(0)] };
    expect(betraege(await eine({ positionen: [becher], ...nurZustand }))).toEqual([["rest-t-1", 10_000, false]]);
    expect(betraege(await eine({ positionen: [becher, gutschrift(10_000)], ...nurZustand }))).toEqual([["101", 10_000, false]]);
    // Alles erstattet, darunter eine Gutschrift: Die Summe steht fest, unklar ist nichts
    const mitTeil = await eine({ positionen: [becher, gutschrift(3000)], erstattungen: [rueckzahlung(10_000)] });
    expect(betraege(mitTeil)).toEqual([["77", 10_000, false]]);
    // Die Rückzahlung läuft noch, der Zustand sagt schon „erstattet“
    expect(betraege(await eine({ positionen: [becher], erstattungen: [rueckzahlung(10_000, { laeuft: true })] }))).toEqual([["rest-t-1", 10_000, false]]);
  });

  it("hält eine Anzahlung nicht für eine bezahlte Bestellung, weil ein Teil davon zurückging", async () => {
    // Von 100 € sind 40 € gezahlt und 10 € davon erstattet
    const b = await eine({ positionen: [becher], angezahlt: true, erstattungen: [rueckzahlung(1000)] });
    expect(b).toMatchObject({
      bezahltAm: null,
      brutto: 10_000,
      erstattungen: [],
      problem: expect.stringContaining("nirgends steht, dass die Bestellung vorher ganz bezahlt"),
    });
    expect(await eine({ positionen: [becher], angezahlt: true, zustand: "refunded" })).toMatchObject({ bezahltAm: null, problem: expect.any(String) });
  });
});

describe("Abruf aus Shopware", () => {
  const viele = (anzahl: number, wann: (i: number) => string) => Array.from({ length: anzahl }, (_, i) => bestellung({ id: 1000 + i, geaendert: wann(i) }));
  const alle = async (shop: Testshop, seit = SEIT) => {
    const [ids, bis, anfragen] = [new Set<string>(), [] as string[], { zahl: 0 }];
    const mitzaehlen = (url: URL, body: string) => {
      anfragen.zahl++;
      return shop.stoerung?.(url, body) ?? null;
    };
    const gezaehlt = { ...shop, stoerung: mitzaehlen };
    for await (const seite of shopSeiten(client(gezaehlt, { now: () => Date.parse("2026-12-31T00:00:00Z") }), seit, 200)) {
      for (const b of seite.bestellungen) ids.add(b.id);
      if (seite.bis) bis.push(seite.bis);
    }
    return { ids, bis, anfragen: anfragen.zahl };
  };

  it("holt viele Bestellungen in Zeiträumen, jede mindestens einmal, und rückt immer weiter", async () => {
    const bestellungen = viele(700, (i) => new Date(Date.parse("2026-12-05T00:00:00Z") + i * 3_000_000).toISOString());
    const { ids, bis, anfragen } = await alle({ bestellungen: bestellungen.map((b) => ({ ...b, bestellt: b.geaendert, bezahlt: b.geaendert })) });
    expect(ids.size).toBe(700);
    expect(bis.length).toBeGreaterThan(1);
    expect(bis.map((b) => Date.parse(b))).toEqual(bis.map((b) => Date.parse(b)).toSorted((a, b) => a - b));
    expect(anfragen).toBeLessThan(80);
  });

  it("kommt auch voran, wenn sehr viele im selben Augenblick geändert wurden", async () => {
    const { ids, anfragen } = await alle({ bestellungen: viele(620, () => "2026-12-05T00:00:00Z") }, "2026-12-05T00:00:00.000Z");
    expect(ids.size).toBe(620);
    expect(anfragen).toBeLessThan(80);
  });

  it("lässt keine Bestellung aus, wenn sich während des Abrufs eine andere ändert", async () => {
    // 1.500 Änderungen; 1003 ändert sich, nachdem ihre Seite gelesen ist, und fällt aus dem Zeitraum
    const wann = (i: number) => new Date(Date.parse("2026-12-05T00:00:00Z") + i * 60_000).toISOString();
    const bestellungen = viele(1500, wann).map((b) => ({ ...b, bestellt: "2026-11-02T10:00:00Z", bezahlt: "2026-11-02T10:05:00Z" }));
    const shop: Testshop = { bestellungen };
    shop.stoerung = (_url, body) => {
      const { filter, page } = JSON.parse(body || "{}") as { filter?: { type: string; field?: string }[]; page?: number };
      // Nach der ersten Seite mit Inhalt, gleich wie der Abruf blättert
      const zweite = (page ?? 1) > 1 || filter?.some((f) => f.type === "equalsAny" && f.field === "id");
      if (zweite) bestellungen[3] = { ...bestellungen[3]!, geaendert: "2026-12-30T00:00:00Z" };
      return null;
    };
    const { ids } = await alle(shop);
    expect(ids.has("1050")).toBe(true);
    expect(ids.size).toBe(1500);
  });

  it("merkt sich als Stand nichts, was erst während des Lesens geschah", async () => {
    const beginn = Date.parse("2026-12-10T00:00:00Z");
    const shop: Testshop = { bestellungen: [bestellung(), bestellung({ id: 2, geaendert: "2026-12-10T00:00:03Z" })] };
    expect(await client(shop, { now: () => beginn }).seite(SEIT)).toMatchObject({ bis: "2026-12-10T00:00:00.000Z", weitere: false });
  });

  it("sieht auch eine Änderung nur an der Zahlung", async () => {
    // Die Bestellung selbst ist alt; bezahlt und erstattet wurde sie danach
    const b = bestellung({ bestellt: "2026-11-02T10:00:00Z", bezahlt: "2026-11-02T10:05:00Z", geaendert: "2026-11-02T10:05:00Z" });
    const spaet = { ...b, erstattungen: [{ id: 5, am: "2026-12-05T10:00:00Z", brutto: 500 }] };
    expect((await client({ bestellungen: [b] }).seite(SEIT)).bestellungen).toHaveLength(0);
    expect((await client({ bestellungen: [spaet] }).seite(SEIT)).bestellungen).toMatchObject([{ erstattungen: [{ brutto: 500 }] }]);
  });

  it("meldet sich neu an, wenn das Token abgelaufen ist, und wartet bei Überlast so lange, wie der Shop verlangt", async () => {
    const shop: Testshop = { bestellungen: [bestellung()] };
    // let: Uhr des Tests
    let uhr = Date.parse("2026-12-10T00:00:00Z");
    const pausen: number[] = [];
    const c = client(shop, { now: () => uhr, sleep: async (ms: number) => void pausen.push(ms) });
    await c.seite(SEIT);
    expect(shop.anmeldungen).toBe(1);
    uhr += 600_000;
    await c.seite(SEIT);
    expect(shop.anmeldungen).toBe(2);
    // Zurückgezogen, bevor es abläuft: einmal neu
    shop.anmeldungen = 7;
    await c.seite(SEIT);
    expect(shop.anmeldungen).toBe(8);
    const ueberlast = [new Response("", { status: 429, headers: { "retry-after": "12" } })];
    shop.stoerung = () => ueberlast.pop() ?? null;
    await c.seite(SEIT);
    expect(pausen).toEqual([12_000]);
  });

  it("prüft den Zugang und nennt je Fehler, woran es liegt", async () => {
    await expect(client({ bestellungen: [bestellung()] }).pruefen()).resolves.toEqual({ name: "shop.example", waehrung: "EUR", hinweise: [] });
    const falsch = shopwareClient(
      { adresse: "https://shop.example", zugangsId, schluessel: "falsch" },
      { fetch: testshop({ bestellungen: [] }) as unknown as typeof fetch, sleep: async () => {} },
    );
    await expect(falsch.pruefen()).rejects.toMatchObject({ status: 401, message: expect.stringContaining("Zugangs-ID oder Sicherheitsschlüssel") });
    await expect(client({ bestellungen: [], fehlendeRechte: ["order:read", "order_address:read"] }).pruefen()).rejects.toThrow(
      "Der Shop lehnt den Zugang ab: Es fehlen die Rechte order:read, order_address:read.",
    );
    const anmeldeseite = () => new Response("<html><title>Anmelden</title></html>");
    await expect(client({ bestellungen: [], stoerung: anmeldeseite }).pruefen()).rejects.toThrow("antwortet eine Webseite");
    await expect(client({ bestellungen: [], stoerung: () => new Response("", { status: 404 }) }).pruefen()).rejects.toThrow("keine Schnittstelle des Shops");
  });

  it.each([
    ["6.5.0.0", false],
    ["6.5.6.1", false],
    ["6.4.20.2", false],
    ["6.5.7.0", true],
    ["6.6.0.0-rc1", true],
    ["6.7.9999999-dev", true],
    ["7.0.0", true],
  ])("nimmt Shopware %s: %s", async (version, geht) => {
    const pruefung = client({ bestellungen: [bestellung()], version }).pruefen();
    if (geht) await expect(pruefung).resolves.toMatchObject({ name: "shop.example" });
    else await expect(pruefung).rejects.toThrow(`Der Shop läuft mit Shopware ${version}. OpenBuch braucht mindestens 6.5.7`);
  });

  it("kommt ohne die Rechte an Rückzahlungen aus und sagt es", async () => {
    const fehlendeRechte = ["order_transaction_capture:read", "order_transaction_capture_refund_position:read"];
    const shop = { bestellungen: [bestellung({ erstattungen: [{ id: 5, am: "2026-12-05T10:00:00Z", brutto: 500 }] })], fehlendeRechte };
    expect((await client(shop).pruefen()).hinweise).toEqual([expect.stringContaining("order_transaction_capture:read")]);
    expect((await client(shop).seite(SEIT)).bestellungen).toMatchObject([{ erstattungen: [], hinweis: expect.stringContaining("Betrag") }]);
  });
});
