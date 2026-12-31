import { addDays } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR, shopAufbau, vor } from "./test-shop.ts";

/* Shopware und ePages bis zum Beleg: was ihre Angaben von denen der anderen Shops unterscheidet. Den gemeinsamen Weg prüft shops.test.ts */
describe.skipIf(!testDatabaseUrl)("Shopware und ePages (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let s: Awaited<ReturnType<typeof shopAufbau>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    s = await shopAufbau(sql);
  }, 180_000);
  afterAll(async () => {
    s?.psp.setShopAbruf(null);
    await sql?.end();
  });
  beforeEach(() => s.firma());

  const klaeren = async () => (await s.shops.shopUebersicht()).klaeren;
  const tasse = (brutto: number, satz = 19) => [{ name: "Tasse", brutto, satz }];
  const wien = { land: "AT", plz: "1010", ort: "Wien", firma: "Café GmbH", ustId: "ATU12345675" };

  describe.each(["shopware", "epages"] as const)("%s", (anbieter) => {
    it("meldet eine Änderung nach der Rechnung und lässt die Rechnung, wie sie ist", async () => {
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung({ positionen: tasse(2380) })]);
      await s.lauf(id, [s.bestellung({ positionen: tasse(1190), geaendert: vor(1) })]);
      expect(await klaeren()).toMatchObject([{ status: "gebucht", grund: expect.stringMatching(/nennt jetzt 11,90.*übernommen sind 23,80/) }]);
      expect(await sql`select gross::int from invoices`).toEqual([{ gross: 2380 }]);
    });

    it("macht bei zwei Läufen zur selben Zeit nur eine Rechnung", async () => {
      const { id } = await s.verbinden(anbieter);
      const laeufe = await Promise.allSettled([s.lauf(id, [s.bestellung()]), s.lauf(id, [s.bestellung()])]);
      expect(laeufe.map((l) => l.status).toSorted()).toEqual(["fulfilled", "rejected"]);
      expect(laeufe.find((l) => l.status === "rejected")).toMatchObject({ reason: { message: expect.stringContaining("gerade abgeglichen") } });
      expect(await sql`select gross::int from invoices`).toEqual([{ gross: 3979 }]);
    });

    it("gleicht einen Cent Rundung aus und klärt, was darüber hinausgeht", async () => {
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung({ brutto: 3980 }), s.bestellung({ id: 1002, brutto: 4500 })]);
      expect(await s.vorgaenge()).toMatchObject([
        { nummer: "B-1001", status: "gebucht", gross: 3980 },
        { nummer: "B-1002", status: "klaeren", grund: expect.stringContaining("Die Positionen ergeben") },
      ]);
    });

    it("rechnet aus einem Nettoshop auf den Cent brutto", async () => {
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung({ steuerart: "net", kunde: { firma: "Muster GmbH" } })]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", gross: 3979, tax: 447, tax_treatment: "regulaer" }]);
    });

    it("legt Lieferung und Leistung an Unternehmen in der EU steuerfrei als Entwurf an", async () => {
      const { id } = await s.verbinden(anbieter);
      const frei = { steuerart: "tax-free" as const, kunde: wien, positionen: tasse(2000) };
      await s.lauf(id, [s.bestellung(frei)]);
      expect(await klaeren()).toMatchObject([{ belegEntwurf: true, grund: expect.stringContaining("§ 6a UStG") }]);
      await s.firma();
      const digital = await s.verbinden(anbieter, { leistung: "digital" });
      await s.lauf(digital.id, [s.bestellung(frei)]);
      expect(await klaeren()).toMatchObject([{ belegEntwurf: true, grund: expect.stringContaining("§ 13b") }]);
      expect(await sql`select tax_treatment, gross::int, tax::int from invoices`).toEqual([{ tax_treatment: "reverse_charge", gross: 2000, tax: 0 }]);
    });

    it("nimmt nach dem Wechsel zum One-Stop-Shop die Steuer des Ziellands", async () => {
      const oss = await import("../oss/index.ts");
      await oss.speichereOssWechsel(ACTOR, { ab: addDays(today(), -30), verfahren: "zielland", grund: "schwelle" });
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung({ kunde: { land: "FR", plz: "69002", ort: "Lyon" }, positionen: tasse(2400, 20) })]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", tax_treatment: "oss_ware", gross: 2400, tax: 400 }]);
    });

    it("weist als Kleinunternehmer keine Steuer aus und lehnt Bestellungen mit Steuer ab", async () => {
      await s.firma({ kleinunternehmer: true });
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002, positionen: tasse(2000, 0) })]);
      expect(await s.vorgaenge()).toMatchObject([
        { status: "klaeren", grund: expect.stringContaining("§ 14c Abs. 2 UStG") },
        { status: "gebucht", tax_treatment: "kleinunternehmer", gross: 2000, tax: 0 },
      ]);
    });

    it("lässt Zahlungen aus, die über PayPal oder Überweisung kommen", async () => {
      const { id } = await s.verbinden(anbieter);
      const [paypal, vorkasse] = anbieter === "shopware" ? ["swag_paypal_acdc", "payment_prepayment"] : ["PayPal PLUS", "vorkasse"];
      await s.lauf(id, [
        s.bestellung({ zahlungsart: paypal! }),
        s.bestellung({ id: 1002, zahlungsart: vorkasse! }),
        s.bestellung({ id: 1003, zahlungsart: "Klarna" }),
      ]);
      expect((await s.vorgaenge()).map((v) => [v.nummer, v.status, v.bezahlt])).toEqual([
        ["B-1001", "gebucht", false],
        ["B-1002", "gebucht", false],
        ["B-1003", "gebucht", true],
      ]);
    });

    it("nennt beim Verbinden am Feld, woran es liegt", async () => {
      await expect(
        s.verbinden(anbieter, { eingabe: anbieter === "shopware" ? { zugangsId: "SWIA", sicherheitsschluessel: "x" } : { token: "x" } }),
      ).rejects.toMatchObject({
        message: expect.stringMatching(
          anbieter === "shopware" ? /^Shopware: Der Shop kennt Zugangs-ID oder/ : /^ePages: Der Shop lehnt das Token ab.*orders_read/,
        ),
        felder: anbieter === "shopware" ? ["zugangsId", "sicherheitsschluessel"] : ["token"],
      });
      s.falsch.stoerung = () => new Response("<html><title>Anmelden</title></html>");
      await expect(s.verbinden(anbieter)).rejects.toThrow("antwortet eine Webseite");
      await expect(s.verbinden(anbieter, { adresse: "http://shop.example/rs/shops/x" })).rejects.toMatchObject({ felder: ["adresse"] });
    });
  });

  it("nimmt bei ePages die Adresse der Verwaltung und ordnet sie der Schnittstelle zu", async () => {
    await s.verbinden("epages");
    expect((await s.shops.shopUebersicht()).shops[0]!.adresse).toBe("https://shop.example/rs/shops/Kaffeeladen");
    await expect(s.verbinden("epages", { adresse: "https://shop.example/" })).rejects.toThrow("rs/shops/meinshop");
  });

  it("hakt einen Hinweis ohne Betrag ab und storniert, sobald Shopware alles erstattet nennt", async () => {
    const { id } = await s.verbinden("shopware");
    const teil = s.bestellung({ zustand: "refunded_partially", erstattungen: [{ id: 51, am: vor(3), brutto: 500 }], geaendert: vor(3) });
    await s.lauf(id, [teil]);
    const [offen] = await klaeren();
    expect(offen).toMatchObject({ status: "gebucht", belegNummer: expect.any(String), grund: expect.stringContaining("den Betrag nennt er nicht") });
    await s.shops.vorgangEntscheiden(ACTOR, { id: offen!.id, aktion: "erledigt" });
    await s.lauf(id, [teil]);
    expect(await klaeren()).toEqual([]);
    expect(await s.lauf(id, [{ ...teil, zustand: "refunded", erstattungen: [{ id: 51, am: vor(1), brutto: 0 }], geaendert: vor(1) }])).toEqual({ fehler: [] });
    expect((await s.vorgaenge()).find((v) => v.art === "erstattung")).toMatchObject({ status: "gebucht", kind: "storno", gross: -3979 });
  });

  it("schreibt auch auf einen Sammelbeleg, dass zu einer Rücksendung in ePages die Gutschrift fehlt", async () => {
    const { id } = await s.verbinden("epages", { belegart: "sammel" });
    await s.lauf(id, [s.bestellung({ zurueck: vor(2) })]);
    expect(await klaeren()).toMatchObject([{ status: "gebucht", grund: expect.stringContaining("eine Gutschrift gibt es dort nicht") }]);
  });
});
