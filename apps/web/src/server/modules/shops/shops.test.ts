import { addDays } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR, type Anbieter, shopAufbau, vor } from "./test-shop.ts";

/* Vom Shop bis zur gebuchten Zahlung, gegen einen nachgebauten Shop */
describe.skipIf(!testDatabaseUrl)("Webshops (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let s: Awaited<ReturnType<typeof shopAufbau>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    s = await shopAufbau(sql);
  }, 120_000);
  afterAll(async () => {
    s?.psp.setShopAbruf(null);
    await sql?.end();
  });
  beforeEach(() => s.firma());

  const klaeren = async () => (await s.shops.shopUebersicht()).klaeren;

  describe.each<Anbieter>(["woocommerce", "shopify", "shopware", "epages"])("%s", (anbieter) => {
    /** Shopware und ePages nennen keine Gebühren */
    const gebuehren = (anzahl: number) => (anbieter === "woocommerce" || anbieter === "shopify" ? Array.from({ length: anzahl }, () => -85) : []);

    it("macht aus einer Bestellung eine bezahlte Rechnung und ordnet die Zahlung zu; ein zweiter Lauf ändert nichts", async () => {
      const { id, hinweise } = await s.verbinden(anbieter);
      expect(hinweise).toEqual([]);
      expect(await s.lauf(id, [s.bestellung()])).toEqual({ fehler: [] });
      expect(await s.vorgaenge()).toMatchObject([
        { art: "bestellung", nummer: "B-1001", status: "gebucht", kind: "rechnung", gross: 3979, tax: 447, bezahlt: true },
      ]);
      const [rechnung] = await sql`select buyer_order_reference, paid_via, service_date::text, issue_date::text, status from invoices`;
      expect(rechnung).toMatchObject({ buyer_order_reference: "B-1001", service_date: addDays(today(), -10), issue_date: today(), status: "final" });
      // Forderung ausgeglichen, Erlöse je Satz, und höchstens die Gebühr ist noch zu buchen
      expect([await s.konto("1400"), await s.konto("8300"), await s.konto("8400")]).toEqual([0, -1868, -1664]);
      expect((await s.offeneUmsaetze()).map((u) => u.betrag)).toEqual(gebuehren(1));
      expect(await sql`select 1 from openbuch_shop_daten`).toHaveLength(0);
      expect(await s.lauf(id, [s.bestellung({ geaendert: vor(1) })])).toEqual({ fehler: [] });
      expect(await sql`select 1 from invoices`).toHaveLength(1);
    });

    it("korrigiert bei einer Teilerstattung mit dem Satz des Shops und storniert bei voller", async () => {
      const { id } = await s.verbinden(anbieter);
      const teil = s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 1999, grund: "Beschädigt", positionen: [0] }], geaendert: vor(3) });
      const voll = s.bestellung({ id: 1002, erstattungen: [{ id: 52, am: vor(2), brutto: 3979, positionen: [0, 1, 2] }], geaendert: vor(2) });
      await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002 })]);
      expect(await s.lauf(id, [teil, voll])).toEqual({ fehler: [] });
      const erstattungen = (await s.vorgaenge()).filter((v) => v.art === "erstattung");
      expect(erstattungen).toMatchObject([
        { nummer: "B-1001", status: "gebucht", kind: "korrektur", gross: -1999, tax: -131, bezahlt: true, zahlung_fehler: "" },
        { nummer: "B-1002", status: "gebucht", kind: "storno", gross: -3979, bezahlt: true, zahlung_fehler: "" },
      ]);
      expect(await s.konto("1400")).toBe(0);
      expect((await s.offeneUmsaetze()).map((u) => u.betrag)).toEqual(gebuehren(2));
      expect(await s.lauf(id, [{ ...teil, geaendert: vor(1) }])).toEqual({ fehler: [] });
      expect(await sql`select 1 from invoices`).toHaveLength(4);
    });

    it("fasst Privatkunden je Tag in einem Beleg zusammen, Firmen bekommen eine Rechnung", async () => {
      const { id } = await s.verbinden(anbieter, { belegart: "sammel" });
      const firma = s.bestellung({ id: 1003, kunde: { firma: "Muster GmbH" } });
      const heute = s.bestellung({ id: 1004, bezahlt: vor(0), geaendert: vor(0) });
      await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002 }), firma, heute]);
      expect(await s.vorgaenge()).toMatchObject([
        { nummer: "B-1001", status: "gebucht", gross: 7958, bezahlt: true },
        { nummer: "B-1002", status: "gebucht", gross: 7958, bezahlt: true },
        { nummer: "B-1003", status: "gebucht", gross: 3979, bezahlt: true },
        { nummer: "B-1004", status: "offen", grund: expect.stringContaining("sobald der Tag vorbei ist") },
      ]);
      expect(await sql`select 1 from invoices`).toHaveLength(2);
      const erstattet = s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 1490, positionen: [1] }], geaendert: vor(0) });
      expect(await s.lauf(id, [erstattet])).toEqual({ fehler: [] });
      const [minderung] = (await s.vorgaenge()).filter((v) => v.art === "erstattung");
      expect(minderung).toMatchObject({ status: "gebucht", kind: "korrektur", gross: -1490, tax: -238, bezahlt: true });
    });

    it("trennt den Shop, behält die Belege und bringt beim Verbinden nichts doppelt", async () => {
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung()]);
      await s.shops.shopTrennen(ACTOR, id);
      expect((await s.shops.shopUebersicht()).shops).toMatchObject([{ verbunden: false, konto: null, gebucht: 1 }]);
      expect(await sql`select ciphertext, key_hint from openbuch_shops`).toEqual([{ ciphertext: null, key_hint: "" }]);
      expect(await sql`select 1 from psp_connections`).toHaveLength(0);
      await expect(s.shops.shopAbgleichen(id, null as never)).rejects.toThrow("getrennt");
      const wieder = await s.verbinden(anbieter);
      expect(wieder.id).toBe(id);
      await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002 })]);
      expect(await sql`select 1 from invoices`).toHaveLength(2);
      expect(await sql`select 1 from bank_transactions where amount > 0`).toHaveLength(2);
    });
  });

  it("nimmt für Privatkunden in der EU die Steuer des Ziellands, wenn sie gilt, sonst die deutsche mit Schwelle", async () => {
    const { id } = await s.verbinden("woocommerce");
    const franz = { land: "FR", plz: "69002", ort: "Lyon" };
    const mitFranz = s.bestellung({ kunde: franz, positionen: [{ name: "Tasse", brutto: 2400, satz: 20 }] });
    const mitDeutsch = s.bestellung({ id: 1002, kunde: franz, positionen: [{ name: "Tasse", brutto: 2380, satz: 19 }] });
    await s.lauf(id, [mitFranz, mitDeutsch]);
    expect(await s.vorgaenge()).toMatchObject([
      { status: "klaeren", grund: expect.stringContaining("One-Stop-Shop") },
      { status: "gebucht", tax_treatment: "regulaer", tax: 380 },
    ]);
    const [schwelle] = await sql`select tax_details->'euConsumer' as eu from invoices`;
    expect(schwelle!.eu).toEqual({ isPrivateCustomer: true, supplyKind: "electronic_or_distance" });

    const oss = await import("../oss/index.ts");
    await oss.speichereOssWechsel(ACTOR, { ab: addDays(today(), -10), verfahren: "zielland", grund: "schwelle" });
    const [offen] = await klaeren();
    await s.shops.vorgangEntscheiden(ACTOR, { id: offen!.id, aktion: "erneut" });
    await s.lauf(id, [mitFranz, { ...mitDeutsch, id: 1003, nummer: "B-1003" }]);
    expect(await s.vorgaenge()).toMatchObject([
      { status: "gebucht", tax_treatment: "oss_ware", gross: 2400, tax: 400, bezahlt: true },
      { nummer: "B-1002", status: "gebucht" },
      { nummer: "B-1003", status: "klaeren", grund: expect.stringContaining("Prüf die Steuersätze des Shops für FR") },
    ]);
    // 8320 Erlöse und 1767 Steuer des Ziellands, nichts davon in der deutschen Voranmeldung
    expect([await s.konto("8320"), await s.konto("1767")]).toEqual([-2000, -400]);
  });

  it("schreibt keine Rechnungen, wenn der Shop sie schreibt, und bucht die Steuer des Ziellands mit der Zahlung", async () => {
    const oss = await import("../oss/index.ts");
    await oss.speichereOssWechsel(ACTOR, { ab: addDays(today(), -10), verfahren: "zielland", grund: "schwelle" });
    const { id } = await s.verbinden("shopify", { belegart: "shop" });
    const firma = s.bestellung({ kunde: { firma: "Muster GmbH" } });
    const franz = s.bestellung({
      id: 1002,
      kunde: { land: "FR", plz: "69002" },
      positionen: [
        { name: "Tasse", brutto: 2400, satz: 20 },
        { name: "Buch", brutto: 1055, satz: 5.5 },
      ],
    });
    const schweiz = s.bestellung({ id: 1003, kunde: { land: "CH", plz: "8001" }, positionen: [{ name: "Tasse", brutto: 2000, satz: 0 }] });
    await s.lauf(id, [firma, franz, schweiz]);
    expect(await s.vorgaenge()).toMatchObject([
      { status: "gebucht", gross: 3979, bezahlt: true },
      { status: "gebucht", gross: null, bezahlt: true },
      { status: "klaeren", grund: expect.stringContaining("Rechnung übernehmen") },
    ]);
    const direkt = await sql`select amount::int as betrag, category, tax_rate from allocations where category is not null order by amount desc`;
    expect(direkt).toEqual([
      { betrag: 2400, category: "oss_ware", tax_rate: 2000 },
      { betrag: 1055, category: "oss_ware", tax_rate: 550 },
    ]);
  });

  it("legt steuerfreie Lieferungen als Entwurf zur Prüfung an und hakt sie nach dem Festschreiben ab", async () => {
    const { id } = await s.verbinden("woocommerce");
    const ohne = [{ name: "Tasse", brutto: 2000, satz: 0 }];
    await s.lauf(id, [
      s.bestellung({ kunde: { land: "AT", plz: "1010", ort: "Wien", firma: "Café GmbH", ustId: "ATU12345675" }, positionen: ohne }),
      s.bestellung({ id: 1002, kunde: { land: "CH", plz: "8001", ort: "Zürich" }, positionen: ohne }),
      s.bestellung({ id: 1003, positionen: ohne }),
    ]);
    expect(await klaeren()).toMatchObject([
      { nummer: "B-1001", belegEntwurf: true, grund: expect.stringContaining("§ 6a UStG") },
      { nummer: "B-1002", belegEntwurf: true, grund: expect.stringContaining("§ 6 Abs. 4 UStG") },
      { nummer: "B-1003", invoiceId: null, grund: expect.stringContaining("keine Umsatzsteuer berechnet") },
    ]);
    const { finalizeInvoice } = await import("../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../auswertungen/test-umsatz-stand.ts");
    const [entwurf] = await sql`select id from invoices where tax_treatment = 'ausfuhr'`;
    await finalizeInvoice(ACTOR, entwurf!.id as string, kleinunternehmerStand);
    await s.lauf(id, s.falsch.bestellungen);
    expect((await s.vorgaenge()).find((v) => v.nummer === "B-1002")).toMatchObject({ status: "gebucht", tax_treatment: "ausfuhr", bezahlt: true });
  });

  it("nennt den Grund, statt zu raten, und bucht nach der Entscheidung", async () => {
    const { id } = await s.verbinden("shopify");
    const erstattet = { am: vor(2), brutto: 1000 };
    await s.lauf(id, [
      s.bestellung({ erstattungen: [{ id: 51, ...erstattet }] }),
      s.bestellung({ id: 1002, waehrung: "CHF" }),
      s.bestellung({ id: 1003, brutto: 4500 }),
      s.bestellung({ id: 1004, positionen: [{ name: "Gutschein", brutto: 5000, satz: 0, art: "gutschein" }] }),
      s.bestellung({ id: 1005, storniert: true }),
      s.bestellung({ id: 1006, bezahlt: undefined }),
      s.bestellung({ id: 1007, test: true }),
      s.bestellung({ id: 1008, bezahlt: vor(60), erstattungen: [{ id: 58, ...erstattet }] }),
    ]);
    const gruende = Object.fromEntries((await klaeren()).map((v) => [v.nummer, v.grund]));
    expect(gruende).toEqual({
      "B-1001": expect.stringContaining("mehrere Steuersätze"),
      "B-1002": expect.stringContaining("in CHF bezahlt"),
      "B-1003": expect.stringContaining("Trinkgeld"),
      "B-1004": expect.stringContaining("Gutschein"),
      "B-1005": expect.stringContaining("storniert, aber nicht ganz erstattet"),
      "B-1008": expect.stringContaining("vor dem Startdatum"),
    });
    const offen = await klaeren();
    const zu = (nummer: string) => offen.find((v) => v.nummer === nummer)!;
    expect(zu("B-1001").wahl).toBe("aufteilung");
    await s.shops.vorgangEntscheiden(ACTOR, { id: zu("B-1001").id, aktion: "anteilig" });
    await s.shops.vorgangEntscheiden(ACTOR, { id: zu("B-1004").id, aktion: "uebergehen" });
    await s.lauf(id, s.falsch.bestellungen);
    // 1999 von 3979 zu 7 %: 5,02 €, der Rest zu 19 %
    const steuern =
      await sql`select tax_rate, unit_price::int as preis from invoice_lines l join invoices i on i.id = l.invoice_id where i.kind = 'korrektur' order by tax_rate`;
    expect(steuern).toEqual([
      { tax_rate: 700, preis: -502 },
      { tax_rate: 1900, preis: -498 },
    ]);
    expect((await klaeren()).map((v) => v.nummer)).toEqual(["B-1002", "B-1003", "B-1005", "B-1008"]);
  });

  it("fragt nach, wenn der Monat schon gemeldet ist", async () => {
    const { id } = await s.verbinden("woocommerce", { zahlungen: false });
    const tag = addDays(today(), -10);
    await sql`insert into vat_returns (year, month, status) values (${Number(tag.slice(0, 4))}, ${Number(tag.slice(5, 7))}, 'sent')`;
    await s.lauf(id, [s.bestellung()]);
    const [offen] = await klaeren();
    expect(offen).toMatchObject({ wahl: "gemeldet", grund: expect.stringContaining("schon ans Finanzamt gemeldet") });
    await s.shops.vorgangEntscheiden(ACTOR, { id: offen!.id, aktion: "gemeldet" });
    await s.lauf(id, [s.bestellung()]);
    expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", gross: 3979 }]);
  });

  it("weist als Kleinunternehmer keine Steuer aus und lehnt Bestellungen mit Steuer ab", async () => {
    await s.firma({ kleinunternehmer: true });
    const { id } = await s.verbinden("woocommerce", { belegart: "sammel" });
    await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002, positionen: [{ name: "Tasse", brutto: 2000, satz: 0 }] })]);
    expect(await s.vorgaenge()).toMatchObject([
      { status: "klaeren", grund: expect.stringContaining("§ 14c Abs. 2 UStG") },
      { status: "gebucht", tax_treatment: "kleinunternehmer", gross: 2000, tax: 0 },
    ]);
  });

  it("prüft Zugang und Einstellungen und hält Geheimnisse zurück", async () => {
    await expect(s.verbinden("woocommerce", { eingabe: { schluessel: "ck_falsch", geheimnis: "cs_falsch" } })).rejects.toMatchObject({
      message: expect.stringContaining("Der Shop lehnt den Zugang ab"),
      felder: ["schluessel", "geheimnis"],
    });
    await expect(s.verbinden("woocommerce", { adresse: "http://shop.example" })).rejects.toThrow("mit https://");
    await expect(s.verbinden("shopify", { adresse: "https://laden.example" })).rejects.toThrow(".myshopify.com");
    await s.firma({ versteuerung: "soll" });
    await expect(s.verbinden("woocommerce", { zeitpunkt: "versand" })).rejects.toThrow("§ 13 Abs. 1 Nr. 1");
    const { id } = await s.verbinden("woocommerce");
    await expect(s.verbinden("woocommerce")).rejects.toThrow("schon als „Kaffeeladen“ verbunden");
    // Der gespeicherte Schlüssel geht nie an eine andere Adresse
    await expect(s.verbinden("woocommerce", { id, adresse: "https://andere.example", eingabe: {} })).rejects.toThrow("Trag ihn neu ein");
    expect(JSON.stringify(await s.shops.shopUebersicht())).not.toMatch(/ck_test_1234567890|cs_test/);
    await s.lauf(id, [s.bestellung({ waehrung: "CHF" })]);
    const protokoll = await sql`select new_value, old_value from audit_log where table_name like 'openbuch_shop%'`;
    expect(protokoll.length).toBeGreaterThan(0);
    expect(JSON.stringify(protokoll)).not.toMatch(/Erika|ck_test/);
  });
});
