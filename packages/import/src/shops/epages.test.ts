import { describe, expect, it } from "vitest";
import { epagesClient, shopSeiten } from "./index.ts";
import { type Testbestellung, type Testshop, TESTSCHLUESSEL, testshop } from "./testshop.ts";
import type { ShopBestellung } from "./types.ts";

/* Was nur ePages betrifft: Steuer der Bestellung statt der Steuerklasse, Gutscheine, Gutschriften, die Suche nach Bezahltem, Grenze je Stunde */

const SEIT = "2026-12-01T00:00:00.000Z";
const JETZT = Date.parse("2026-12-31T00:00:00Z");
const client = (shop: Testshop, mehr: object = {}, token = TESTSCHLUESSEL.epages) =>
  epagesClient(
    { adresse: "https://shop.example/rs/shops/Kaffeeladen", token },
    { fetch: testshop(shop) as unknown as typeof fetch, now: () => JETZT, sleep: async () => {}, ...mehr },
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
const eine = async (angaben: Partial<Testbestellung>): Promise<ShopBestellung> =>
  (await client({ bestellungen: [bestellung(angaben)] }).seite(SEIT)).bestellungen[0]!;
const kurz = (b: ShopBestellung) => b.positionen.map(({ brutto, satz }) => [brutto, satz]);

describe("Bestellungen aus ePages", () => {
  it("rechnet im Nettoshop die Steuer dazu, auf den Cent der Bestellung", async () => {
    expect(kurz(await eine({ steuerart: "net" }))).toEqual([
      [1999, 700],
      [1490, 1900],
      [490, 1900],
    ]);
  });

  it("nimmt 0 %, wenn der Shop keine Steuer berechnet, obwohl die Steuerklasse 19 % nennt", async () => {
    const b = await eine({
      steuerart: "tax-free",
      kunde: { land: "AT", ustId: "ATU12345675" },
      erstattungen: [{ id: 4, am: "2026-12-05T10:00:00Z", brutto: 1490, positionen: [1] }],
    });
    expect(b.positionen.map((p) => p.satz)).toEqual([0, 0, 0]);
    expect(b.erstattungen).toMatchObject([{ brutto: 1490, teile: [{ satz: 0, brutto: 1490 }] }]);
  });

  it("verteilt einen Gutschein über den Warenkorb auf die Artikel und lässt offen, was nicht zur Steuer passt", async () => {
    // 10 € auf 34,89 € Ware; der Shop rechnet die Steuer auf den Betrag danach
    const steuer = (1999 - 573) * (7 / 107) + (1490 - 427 + 490) * (19 / 119);
    const shop: Testshop = { bestellungen: [bestellung({ gutschein: 1000, brutto: 2979 })] };
    const stoerung = async (url: string, init: RequestInit) => {
      const antwort = await testshop(shop)(url, init);
      if (!/\/orders\/1$/.test(url)) return antwort;
      return Response.json({ ...((await antwort.json()) as object), totalTax: (steuer / 100).toFixed(2) });
    };
    const [mit] = (await client(shop, { fetch: stoerung }).seite(SEIT)).bestellungen;
    expect(kurz(mit!)).toEqual([
      [1426, 700],
      [1063, 1900],
      [490, 1900],
    ]);
    // Dieselbe Bestellung mit der Steuer ohne Gutschein: Die Sätze können nicht stimmen
    expect((await client(shop).seite(SEIT)).bestellungen[0]!.positionen.map((p) => p.satz)).toEqual([null, null, null]);
  });

  it("meldet eine Rücksendung ohne Gutschrift und nimmt „abgelehnt“ als storniert", async () => {
    expect(await eine({ zurueck: "2026-12-06T10:00:00Z" })).toMatchObject({ hinweis: expect.stringContaining("zurückgeschickt"), erstattungen: [] });
    const mitGutschrift = await eine({ zurueck: "2026-12-06T10:00:00Z", erstattungen: [{ id: 4, am: "2026-12-05T10:00:00Z", brutto: 500 }] });
    expect(mitGutschrift.hinweis).toBeUndefined();
    expect(await eine({ storniert: true })).toMatchObject({ storniert: true, bezahltAm: "2026-12-02" });
  });
});

describe("Abruf aus ePages", () => {
  it("findet eine Bestellung, die erst Wochen später bezahlt wurde", async () => {
    // Bezahlt ist für ePages keine Änderung: `updatedFrom` nennt sie nicht
    const spaet = bestellung({ bestellt: "2026-10-01T10:00:00Z", geaendert: "2026-10-01T10:00:00Z", bezahlt: "2026-12-10T10:00:00Z" });
    const alt = bestellung({ id: 2, bestellt: "2026-10-01T10:00:00Z", geaendert: "2026-10-01T10:00:00Z", bezahlt: "2026-10-02T10:00:00Z" });
    const { bestellungen, bis } = await client({ bestellungen: [alt, spaet] }).seite(SEIT);
    expect(bestellungen).toMatchObject([{ id: "1", bezahltAm: "2026-12-10" }]);
    expect(bis).toBe("2026-12-10T10:00:00.000Z");
  });

  it("holt Seite für Seite, jede Bestellung einzeln nur einmal, auch bei vielen im selben Augenblick", async () => {
    const bestellungen = Array.from({ length: 230 }, (_, i) =>
      bestellung({ id: 1000 + i, geaendert: i < 120 ? "2026-12-05T00:00:00Z" : new Date(Date.parse("2026-12-06T00:00:00Z") + i * 60_000).toISOString() }),
    );
    const einzeln: string[] = [];
    const mitzaehlen = ({ pathname }: URL) => {
      if (/\/orders\/\d+$/.test(pathname)) einzeln.push(pathname);
      return null;
    };
    const shop: Testshop = { bestellungen, stoerung: mitzaehlen };
    const seiten: number[] = [];
    for await (const seite of shopSeiten(client(shop), SEIT, 200)) seiten.push(seite.bestellungen.length);
    expect(new Set(einzeln).size).toBe(230);
    expect(seiten[0]).toBe(120);
    expect(einzeln.length).toBeLessThan(400);
  });

  it("wartet kurz, bricht aber ab, wenn die Grenze der Stunde erst später endet", async () => {
    const pausen: number[] = [];
    const grenze = (ab: number) => new Response("", { status: 429, headers: { "x-rate-limit-reset": new Date(JETZT + ab).toISOString() } });
    const antworten = [grenze(20_000)];
    const shop: Testshop = { bestellungen: [bestellung()], stoerung: () => antworten.pop() ?? null };
    const c = client(shop, { sleep: async (ms: number) => void pausen.push(ms) });
    expect((await c.seite(SEIT)).bestellungen).toHaveLength(1);
    expect(pausen).toEqual([20_000]);
    antworten.push(grenze(3_000_000));
    await expect(client(shop).seite(SEIT)).rejects.toThrow("nimmt gerade keine Anfragen mehr an");
  });

  it("prüft den Zugang und nennt je Fehler, woran es liegt", async () => {
    await expect(client({ bestellungen: [bestellung()] }).pruefen()).resolves.toEqual({ name: "shop.example", waehrung: "EUR", hinweise: [] });
    await expect(client({ bestellungen: [] }, {}, "falsch").pruefen()).rejects.toMatchObject({ status: 403, message: expect.stringContaining("orders_read") });
    const andere = epagesClient(
      { adresse: "https://shop.example/rs/shops/Gibtesnicht", token: TESTSCHLUESSEL.epages },
      { fetch: testshop({ bestellungen: [] }) as unknown as typeof fetch, sleep: async () => {} },
    );
    await expect(andere.pruefen()).rejects.toThrow("keine Schnittstelle des Shops");
    await expect(client({ bestellungen: [], stoerung: () => new Response("<html>Anmelden</html>") }).pruefen()).rejects.toThrow("antwortet eine Webseite");
    const weiter = () => new Response("", { status: 302, headers: { location: "http://169.254.169.254/" } });
    await expect(client({ bestellungen: [], stoerung: weiter }).pruefen()).rejects.toThrow("leitet auf eine andere Adresse weiter");
  });
});
