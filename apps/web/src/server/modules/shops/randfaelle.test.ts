import { addDays } from "@haben/core";
import { testshop } from "@haben/import/testshop";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR, shopAufbau, vor } from "./test-shop.ts";

/* Was im Shop nach der Bestellung noch geschieht: Schwelle der EU, Storno, Erstattung, Änderung, abgebrochene und doppelte Läufe */
describe.skipIf(!testDatabaseUrl)("Webshops, Randfälle (Postgres)", { timeout: 120_000 }, () => {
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
  const zuVorgang = async (nummer: string, art = "bestellung") => (await klaeren()).find((v) => v.nummer === nummer && v.art === art);
  const entscheiden = async (nummer: string, aktion: "erneut" | "gemeldet" | "anteilig" | "erledigt" | "uebergehen", art = "bestellung") =>
    s.shops.vorgangEntscheiden(ACTOR, { id: (await zuVorgang(nummer, art))!.id, aktion });
  const erstattung = async (nummer: string) => (await s.vorgaenge()).find((v) => v.nummer === nummer && v.art === "erstattung");
  const tasse = (brutto: number, satz = 19) => [{ name: "Tasse", brutto, satz }];
  const franz = { land: "FR", plz: "69002", ort: "Lyon" };
  const zielland = async () => {
    const oss = await import("../oss/index.ts");
    await oss.speichereOssWechsel(ACTOR, { ab: addDays(today(), -30), verfahren: "zielland", grund: "schwelle" });
  };
  const gemeldet = (tag: string) => sql`insert into vat_returns (year, month, status) values (${Number(tag.slice(0, 4))}, ${Number(tag.slice(5, 7))}, 'sent')`;

  describe("Schwelle für Privatkunden in der EU, wenn der Shop die Rechnungen schreibt", () => {
    it("bucht je Land einen Beleg und zählt ihn mit", async () => {
      const { id } = await s.verbinden("woocommerce", { belegart: "shop" });
      const wien = { land: "AT", plz: "1010", ort: "Wien" };
      await s.lauf(id, [
        s.bestellung({ positionen: tasse(1190) }),
        s.bestellung({ id: 1002, kunde: franz, positionen: tasse(2380) }),
        s.bestellung({ id: 1003, kunde: wien, positionen: tasse(3570) }),
      ]);
      const belege =
        await sql`select buyer->>'land' as land, gross::int, tax_details->'euConsumer'->>'isPrivateCustomer' as privat from invoices order by gross`;
      expect(belege).toEqual([
        { land: "DE", gross: 1190, privat: null },
        { land: "FR", gross: 2380, privat: "true" },
        { land: "AT", gross: 3570, privat: "true" },
      ]);
      const { euSchwellenStand } = await import("../rechnungen/index.ts");
      const { laender } = await euSchwellenStand(Number(addDays(today(), -10).slice(0, 4)));
      expect(laender).toMatchObject([
        { land: "AT", laufend: 3000 },
        { land: "FR", laufend: 2000 },
      ]);
    });

    it("bucht nicht mehr mit deutscher Steuer, sobald die Schwelle überschritten ist", async () => {
      const { id } = await s.verbinden("woocommerce", { belegart: "shop" });
      await s.lauf(id, [
        s.bestellung({ kunde: franz, positionen: tasse(1_190_000) }),
        s.bestellung({ id: 1002, bezahlt: vor(9), kunde: franz, positionen: tasse(1190) }),
        s.bestellung({ id: 1003, bezahlt: vor(9), positionen: tasse(1190) }),
      ]);
      expect(await s.vorgaenge()).toMatchObject([
        { nummer: "B-1001", status: "gebucht", gross: 1_190_000 },
        { nummer: "B-1002", status: "klaeren", grund: expect.stringContaining("über 10.000,00\u00a0€") },
        { nummer: "B-1003", status: "gebucht", gross: 1190 },
      ]);
    });
  });

  describe("Erstattung zu einem Sammelbeleg", () => {
    it.each([true, false])("storniert den Beleg, wenn der Tag nur diese Bestellung hatte (Zahlungen abgerufen: %s)", async (zahlungen) => {
      const { id } = await s.verbinden("woocommerce", { belegart: "sammel", zahlungen });
      await s.lauf(id, [s.bestellung()]);
      const voll = s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 3979, positionen: [0, 1, 2] }], geaendert: vor(3) });
      expect(await s.lauf(id, [voll])).toEqual({ fehler: [] });
      expect(await erstattung("B-1001")).toMatchObject({ status: "gebucht", kind: "storno", gross: -3979, bezahlt: zahlungen, zahlung_fehler: "" });
      expect([await s.konto("1400"), await s.konto("8300"), await s.konto("8400")]).toEqual([0, 0, 0]);
    });

    it.each([true, false])("mindert ihn bei der letzten Erstattung des Tages auf 0, auf den Cent (Zahlungen abgerufen: %s)", async (zahlungen) => {
      const { id } = await s.verbinden("woocommerce", { belegart: "sammel", zahlungen });
      // Zusammen 20,00 € mit 3,19 € Steuer, einzeln 1,60 €: Die Steuer der Minderungen folgt dem Rest
      const paar = [s.bestellung({ positionen: tasse(1000) }), s.bestellung({ id: 1002, positionen: tasse(1000) })];
      await s.lauf(id, paar);
      const voll = (nr: number, tage: number) => ({
        ...paar[nr]!,
        erstattungen: [{ id: 50 + nr, am: vor(tage), brutto: 1000, positionen: [0] }],
        geaendert: vor(tage),
      });
      expect(await s.lauf(id, [voll(0, 4)])).toEqual({ fehler: [] });
      expect(await s.lauf(id, [voll(1, 3)])).toEqual({ fehler: [] });
      expect([await erstattung("B-1001"), await erstattung("B-1002")]).toMatchObject([
        { status: "gebucht", gross: -1000 },
        { status: "gebucht", gross: -1000 },
      ]);
      const [rest] = await sql`select sum(gross)::int as brutto, sum(tax)::int as steuer from invoices`;
      expect(rest).toEqual({ brutto: 0, steuer: 0 });
    });

    it("fragt nach, wenn ihr Monat schon gemeldet ist, auch zusätzlich zur Aufteilung", async () => {
      const { id } = await s.verbinden("shopify", { belegart: "sammel", zahlungen: false });
      await s.lauf(id, [s.bestellung()]);
      await gemeldet(addDays(today(), -3));
      const teil = s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 1000 }], geaendert: vor(3) });
      await s.lauf(id, [teil]);
      expect(await zuVorgang("B-1001", "erstattung")).toMatchObject({ wahl: "gemeldet", grund: expect.stringContaining("schon ans Finanzamt gemeldet") });
      expect(await sql`select 1 from invoices`).toHaveLength(1);
      await entscheiden("B-1001", "gemeldet", "erstattung");
      await s.lauf(id, [teil]);
      expect(await zuVorgang("B-1001", "erstattung")).toMatchObject({ wahl: "aufteilung" });
      await entscheiden("B-1001", "anteilig", "erstattung");
      await s.lauf(id, [teil]);
      expect(await erstattung("B-1001")).toMatchObject({ status: "gebucht", kind: "korrektur", gross: -1000 });
    });
  });

  it("erkennt eine schon gebuchte Erstattung über mehr als die Hälfte wieder", async () => {
    const { id } = await s.verbinden("woocommerce");
    const teil = s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 2489, positionen: [0, 2] }], geaendert: vor(3) });
    await s.lauf(id, [teil]);
    // Abgebrochen, nachdem die Korrektur festgeschrieben, aber bevor sie vermerkt war
    await sql`delete from openbuch_shop_vorgaenge where art = 'erstattung'`;
    expect(await s.lauf(id, [teil])).toEqual({ fehler: [] });
    expect(await erstattung("B-1001")).toMatchObject({ status: "gebucht", kind: "korrektur", gross: -2489 });
    expect(await sql`select 1 from invoices`).toHaveLength(2);
  });

  describe.each(["woocommerce", "shopify"] as const)("Stornierte Bestellung aus %s", (anbieter) => {
    it("bucht sie nicht mehr als Einnahme, wenn sie noch wartete", async () => {
      const { id } = await s.verbinden(anbieter, { belegart: "sammel" });
      const heute = s.bestellung({ bezahlt: vor(0), geaendert: vor(0) });
      await s.lauf(id, [heute]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "offen" }]);
      await s.lauf(id, [{ ...heute, storniert: true }]);
      expect(await zuVorgang("B-1001")).toMatchObject({ grund: expect.stringContaining("storniert, aber nicht ganz erstattet") });
      expect(await sql`select 1 from invoices`).toHaveLength(0);
    });

    it("meldet sie an der gebuchten, bis sie abgehakt oder erstattet ist", async () => {
      const { id } = await s.verbinden(anbieter);
      await s.lauf(id, [s.bestellung(), s.bestellung({ id: 1002 })]);
      const weg = [s.bestellung({ storniert: true, geaendert: vor(2) }), s.bestellung({ id: 1002, storniert: true, geaendert: vor(2) })];
      await s.lauf(id, weg);
      expect(await klaeren()).toMatchObject([
        { nummer: "B-1001", status: "gebucht", grund: expect.stringContaining("storniert") },
        { nummer: "B-1002", status: "gebucht", grund: expect.stringContaining("storniert") },
      ]);
      // Der Shop liefert die zuletzt geänderte Bestellung bei jedem Lauf wieder
      await entscheiden("B-1001", "erledigt");
      const erstattet = { ...weg[1]!, erstattungen: [{ id: 52, am: vor(1), brutto: 3979, positionen: [0, 1, 2] }], geaendert: vor(1) };
      expect(await s.lauf(id, [weg[0]!, erstattet])).toEqual({ fehler: [] });
      expect(await klaeren()).toEqual([]);
      expect(await erstattung("B-1002")).toMatchObject({ kind: "storno", gross: -3979 });
    });
  });

  describe("Verkauf mit der Steuer des Ziellands, den der Shop berechnet", () => {
    const verkauf = (angaben: Parameters<typeof s.bestellung>[0] = {}) =>
      s.bestellung({
        kunde: franz,
        positionen: [
          { name: "Tasse", brutto: 2400, satz: 20 },
          { name: "Buch", brutto: 1055, satz: 5.5 },
        ],
        ...angaben,
      });

    it("sagt gleich, wenn die Zahlung nie auf dem Verrechnungskonto ankommt", async () => {
      await zielland();
      const ohne = await s.verbinden("shopify", { belegart: "shop", zahlungen: false });
      await s.lauf(ohne.id, [verkauf()]);
      expect(await zuVorgang("B-1001")).toMatchObject({ wahl: null, grund: expect.stringContaining("holt keine Zahlungen ab") });
      const { id } = await s.verbinden("woocommerce", { belegart: "shop" });
      await s.lauf(id, [verkauf({ id: 2001, zahlungsart: "bacs" })]);
      expect(await zuVorgang("B-2001")).toMatchObject({ grund: expect.stringContaining("kommt nicht auf das Verrechnungskonto") });
    });

    it("wartet auf die Zahlung und meldet sich nach ein paar Tagen", async () => {
      await zielland();
      const { id } = await s.verbinden("shopify", { belegart: "shop" });
      const frisch = verkauf({ bestellt: vor(3), bezahlt: vor(3), geaendert: vor(2) });
      const ohneGuthaben = async () => {
        s.falsch.bestellungen = [frisch];
        s.falsch.guthaben = [];
        const { kleinunternehmerStand } = await import("../auswertungen/index.ts");
        return s.shops.shopAbgleichen(id, kleinunternehmerStand);
      };
      await ohneGuthaben();
      expect(await s.vorgaenge()).toMatchObject([{ status: "offen", grund: expect.stringContaining("mit der Zahlung") }]);
      await sql`update openbuch_shop_vorgaenge set erfasst_am = now() - interval '10 days', tag = current_date - 10`;
      await ohneGuthaben();
      expect(await zuVorgang("B-1001")).toMatchObject({ grund: expect.stringContaining("noch nicht auf dem Verrechnungskonto") });
      await entscheiden("B-1001", "erneut");
      await s.lauf(id, [frisch]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", bezahlt: true }]);
    });

    it.each(["woocommerce", "shopify"] as const)("bucht die Erstattung dazu als Minderung mit Land und Leistungstag des Verkaufs (%s)", async (anbieter) => {
      await zielland();
      const { id } = await s.verbinden(anbieter, { belegart: "shop" });
      await s.lauf(id, [verkauf()]);
      const teil = verkauf({
        erstattungen: [
          { id: 51, am: vor(3), brutto: 1055, positionen: [1] },
          { id: 52, am: vor(2), brutto: 600 },
        ],
        geaendert: vor(2),
      });
      expect(await s.lauf(id, [teil])).toEqual({ fehler: [] });
      const direkt = () => sql`select a.amount::int as betrag, a.tax_rate as satz, o.land, o.leistungstag::text as tag
        from allocations a join openbuch_oss_einnahmen o on o.allocation_id = a.id order by a.created_at, a.amount desc`;
      const tag = addDays(today(), -10);
      expect(await direkt()).toEqual([
        { betrag: 2400, satz: 2000, land: "FR", tag },
        { betrag: 1055, satz: 550, land: "FR", tag },
        { betrag: -1055, satz: 550, land: "FR", tag },
      ]);
      expect(await zuVorgang("B-1001", "erstattung")).toMatchObject({ brutto: -600, wahl: "anteilig" });
      await entscheiden("B-1001", "anteilig", "erstattung");
      expect(await s.lauf(id, [teil])).toEqual({ fehler: [] });
      expect((await direkt()).slice(3).map((z) => [z.betrag, z.satz])).toEqual([
        [-183, 550],
        [-417, 2000],
      ]);
      expect(await klaeren()).toEqual([]);
    });
  });

  describe("Zwei Läufe zugleich", () => {
    it("buchen einen Sammelbeleg nur einmal", async () => {
      const { id } = await s.verbinden("woocommerce", { belegart: "sammel", zahlungen: false });
      s.falsch.bestellungen = [s.bestellung(), s.bestellung({ id: 1002 })];
      const { kleinunternehmerStand } = await import("../auswertungen/index.ts");
      const [shop] = await sql`select 1 from openbuch_shops`;
      expect(shop).toBeDefined();
      const { shopLaden } = await import("./verbindung.ts");
      const { bestellungAufnehmen } = await import("./aufnehmen.ts");
      const { uebernehmen } = await import("./uebernehmen.ts");
      const { shopClientVon } = await import("../zahlungsdienstleister/index.ts");
      const { zugangVon } = await import("./verbindung.ts");
      const geladen = await shopLaden(id);
      for (const b of (await shopClientVon(zugangVon(geladen)).seite("2020-01-01T00:00:00Z")).bestellungen) await bestellungAufnehmen(geladen, b);
      const weiter = async () => {};
      const laeufe = await Promise.all([uebernehmen(geladen, kleinunternehmerStand, weiter), uebernehmen(geladen, kleinunternehmerStand, weiter)]);
      expect(laeufe).toEqual([[], []]);
      expect(await sql`select gross::int from invoices`).toEqual([{ gross: 7958 }]);
      expect(await s.vorgaenge()).toMatchObject([
        { status: "gebucht", grund: "" },
        { status: "gebucht", grund: "" },
      ]);
    });

    it("hört auf, sobald ein anderer den Shop hat, und lässt dessen Sperre stehen", async () => {
      const { id } = await s.verbinden("woocommerce", { zahlungen: false });
      const { testshop } = await import("@haben/import/testshop");
      const eigentlich = testshop(s.falsch);
      s.psp.setShopAbruf(async (url, init) => {
        await sql`update openbuch_shops set laeuft_seit = '2001-01-01'`;
        return eigentlich(url, init);
      });
      try {
        await s.lauf(id, [s.bestellung()]);
      } finally {
        s.psp.setShopAbruf(eigentlich);
      }
      expect(await sql`select 1 from invoices`).toHaveLength(0);
      expect(await sql`select extract(year from laeuft_seit)::int as jahr from openbuch_shops`).toEqual([{ jahr: 2001 }]);
    });
  });

  describe("Bestellung ändert sich, während ihr Entwurf wartet", () => {
    const cafe = { land: "AT", plz: "1010", ort: "Wien", firma: "Café GmbH", ustId: "ATU12345675" };

    it("bringt den Entwurf auf den neuen Stand und lässt Anhänge und Nummernkreis in Ruhe", async () => {
      const { id } = await s.verbinden("woocommerce");
      await s.lauf(id, [
        s.bestellung({ kunde: cafe, positionen: tasse(2000, 0) }),
        s.bestellung({ id: 1002, kunde: { land: "CH" }, positionen: tasse(3000, 0) }),
      ]);
      const vorher = await sql`select id from invoices order by external_id`;
      await s.lauf(id, [
        s.bestellung({ kunde: cafe, positionen: tasse(2500, 0), geaendert: vor(2) }),
        s.bestellung({ id: 1002, kunde: { land: "CH" }, positionen: tasse(3500, 0), geaendert: vor(2) }),
      ]);
      expect(await sql`select id from invoices order by external_id`).toEqual(vorher);
      expect(await sql`select status, gross::int from invoices order by external_id`).toEqual([
        { status: "draft", gross: 2500 },
        { status: "draft", gross: 3500 },
      ]);
      expect(await klaeren()).toMatchObject([
        { nummer: "B-1001", belegEntwurf: true },
        { nummer: "B-1002", belegEntwurf: true },
      ]);
    });

    it("schreibt den neuen Betrag fest, nicht den alten", async () => {
      const { id } = await s.verbinden("woocommerce");
      // Ohne Straße fehlt eine Pflichtangabe (§ 14 Abs. 4 Nr. 1 UStG): Der Entwurf bleibt liegen
      await s.lauf(id, [s.bestellung({ kunde: { strasse: "" }, positionen: tasse(50_000) })]);
      expect(await klaeren()).toMatchObject([{ belegEntwurf: true }]);
      await s.lauf(id, [s.bestellung({ positionen: tasse(60_000), geaendert: vor(2) })]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", gross: 60_000 }]);
      expect(await sql`select 1 from invoices`).toHaveLength(1);
    });

    it("versucht eine wartende Bestellung nur neu, wenn der Shop etwas geändert hat", async () => {
      const { id } = await s.verbinden("woocommerce");
      const ohne = s.bestellung({ kunde: { strasse: "" }, positionen: tasse(50_000) });
      await s.lauf(id, [ohne]);
      const stand = () => sql`select v.geaendert_am, i.updated_at from openbuch_shop_vorgaenge v join invoices i on i.id = v.invoice_id`;
      const vorher = await stand();
      expect(vorher).toHaveLength(1);
      // Der Shop liefert die zuletzt geänderte Bestellung bei jedem Lauf wieder
      await s.lauf(id, [ohne]);
      expect(await stand()).toEqual(vorher);
    });

    it("nimmt den Entwurf weg, wenn die Bestellung keine Rechnung mehr braucht", async () => {
      const { id } = await s.verbinden("woocommerce", { belegart: "sammel" });
      await s.lauf(id, [s.bestellung({ kunde: cafe, positionen: tasse(2000, 0) })]);
      expect(await sql`select 1 from invoices where status = 'draft'`).toHaveLength(1);
      await s.lauf(id, [s.bestellung({ geaendert: vor(2) })]);
      expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", gross: 3979 }]);
      expect(await sql`select status from invoices`).toEqual([{ status: "final" }]);
    });
  });

  it("nennt am Shop, warum er keine Bestellungen herausgibt", async () => {
    const { id } = await s.verbinden("woocommerce", { zahlungen: false });
    s.psp.setShopAbruf(async () => Response.json({ message: "Schlüssel <b>widerrufen</b>" }, { status: 401 }));
    try {
      const { fehler } = await s.shops.shopAbgleichen(id, async () => null as never);
      expect(fehler).toEqual(["WooCommerce: Der Shop lehnt den Zugang ab: Schlüssel widerrufen"]);
    } finally {
      s.psp.setShopAbruf(testshop(s.falsch));
    }
  });

  it("holt auch Bestellungen kurz nach Mitternacht am ersten Tag", async () => {
    const ab = addDays(today(), -20);
    const { id } = await s.verbinden("woocommerce", { ab });
    const nachts = `${addDays(ab, -1)}T23:30:00Z`;
    await s.lauf(id, [s.bestellung({ bestellt: nachts, bezahlt: nachts, geaendert: nachts })]);
    expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", bezahlt: true }]);
  });

  it("holt mit einem früheren Start auch die Zahlungen von damals", async () => {
    const { id } = await s.verbinden("shopify", { ab: addDays(today(), -5) });
    const alt = s.bestellung();
    await s.lauf(id, [alt]);
    expect(await s.vorgaenge()).toEqual([]);
    await s.verbinden("shopify", { id, eingabe: {}, zahlungen: false, ab: addDays(today(), -40) });
    expect(await s.lauf(id, [alt])).toEqual({ fehler: [] });
    expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht", bezahlt: true }]);
    // Ein späterer Start am Shop lässt das Konto, wie es ist
    await s.verbinden("shopify", { id, eingabe: {}, ab: addDays(today(), -5) });
    expect(await sql`select abruf_start::text as ab from psp_connections`).toEqual([{ ab: addDays(today(), -40) }]);
  });

  it("lässt eine Erstattung von vor dem Startdatum nicht verschwinden, wenn man es noch einmal versucht", async () => {
    const { id } = await s.verbinden("shopify");
    const alt = s.bestellung({ bezahlt: vor(60), erstattungen: [{ id: 58, am: vor(2), brutto: 3979, positionen: [0, 1, 2] }] });
    await s.lauf(id, [alt]);
    await entscheiden("B-1001", "erneut", "erstattung");
    await s.lauf(id, [alt]);
    expect(await zuVorgang("B-1001", "erstattung")).toMatchObject({ grund: expect.stringContaining("vor dem Startdatum") });
    // Mit dem Startdatum davor kommt die Bestellung nach und die Erstattung von selbst dazu
    await s.verbinden("shopify", { id, eingabe: {}, ab: addDays(today(), -70) });
    await s.lauf(id, [alt]);
    expect(await erstattung("B-1001")).toMatchObject({ status: "gebucht", kind: "storno" });
  });

  it("meldet eine vor dem Versand ganz erstattete Bestellung, statt ewig auf den Versand zu warten", async () => {
    const { id } = await s.verbinden("woocommerce", { zeitpunkt: "versand" });
    await s.lauf(id, [s.bestellung()]);
    expect(await s.vorgaenge()).toMatchObject([{ status: "offen", grund: expect.stringContaining("Versand") }]);
    await s.lauf(id, [s.bestellung({ erstattungen: [{ id: 51, am: vor(3), brutto: 3979, positionen: [0, 1, 2] }], geaendert: vor(3) })]);
    expect(await zuVorgang("B-1001")).toMatchObject({ grund: expect.stringContaining("vor dem Versand ganz erstattet") });
    expect(await sql`select 1 from invoices`).toHaveLength(0);
  });

  it("schreibt keine Rechnung über einen eingelösten Gutschein, die dann zum Teil offen bliebe", async () => {
    const { id } = await s.verbinden("shopify");
    await s.lauf(id, [s.bestellung({ mitGutschein: 1000 })]);
    expect(await zuVorgang("B-1001")).toMatchObject({ grund: expect.stringContaining("10,00\u00a0€ sind mit einem Gutschein") });
    expect(await sql`select 1 from invoices`).toHaveLength(0);
  });
});
