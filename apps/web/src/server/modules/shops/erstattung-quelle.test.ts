import type { Testbestellung } from "@haben/import/testshop";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, shopAufbau, vor } from "./test-shop.ts";

/*
 * Dieselbe Erstattung nennt ein Shop nacheinander auf verschiedene Weise, und verschiedene stehen nebeneinander: Gebucht wird nie mehr, als
 * erstattet ist, und keine verschwindet still. Dazu Hinweise und Zahlungen, die sonst verloren gingen.
 */
describe.skipIf(!testDatabaseUrl)("Erstattungen, die ihre Quelle wechseln (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let s: Awaited<ReturnType<typeof shopAufbau>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    s = await shopAufbau(sql);
  }, 600_000);
  afterAll(async () => {
    s?.psp.setShopAbruf(null);
    await sql?.end();
  });
  beforeEach(() => s.firma());

  const becher = { name: "Becher", brutto: 10_000, satz: 19 };
  const gutschrift = (brutto: number, tage: number) => ({ name: "Gutschrift", brutto: -brutto, satz: 19, typ: "credit", am: vor(tage) });
  const rueckzahlung = (brutto: number, tage: number, mehr: object = {}) => ({ id: 77, am: vor(tage), brutto, ...mehr });
  /** 100 €, am selben Tag noch ein Verkauf über 500 €, damit ein Sammelbeleg mehr mindern könnte, als die Bestellung wert ist */
  const mitAnderer = (angaben: Partial<Testbestellung>, geaendert: number): Testbestellung[] => [
    s.bestellung({ positionen: [becher], ...angaben, geaendert: vor(geaendert) }),
    s.bestellung({ id: 1002, positionen: [{ ...becher, brutto: 50_000 }] }),
  ];
  const klaeren = async () => (await s.shops.shopUebersicht()).klaeren;
  /** Korrekturen, Stornos und Einnahmenminderungen */
  const gemindert = async () =>
    (await sql`select gross::int from invoices where corrects_id is not null and status = 'final' order by gross`).map((z) => z.gross as number);
  const vomKonto = async () => (await sql`select amount::int as betrag from bank_transactions where amount < 0 order by amount`).map((z) => z.betrag as number);
  const zugeordnet = async () => (await s.vorgaenge()).filter((v) => v.art === "erstattung").map((v) => [v.status, v.bezahlt, v.zahlung_fehler]);

  describe.each(["rechnung", "sammel"] as const)("Belegart %s", (belegart) => {
    it("bucht 30 € einmal, die erst als Gutschrift und einen Tag später als Rückzahlung kommen", async () => {
      const { id } = await s.verbinden("shopware", { belegart });
      await s.lauf(id, mitAnderer({ positionen: [becher, gutschrift(3000, 5)] }, 5));
      const danach = mitAnderer({ positionen: [becher, gutschrift(3000, 5)], erstattungen: [rueckzahlung(3000, 4)] }, 4);
      expect(await s.lauf(id, danach)).toEqual({ fehler: [] });
      expect(await s.lauf(id, danach)).toEqual({ fehler: [] });
      expect(await gemindert()).toEqual([-3000]);
      expect(await vomKonto()).toEqual([-3000]);
      expect(await zugeordnet()).toEqual([["gebucht", true, ""]]);
      expect(await klaeren()).toEqual([]);
    });

    it("bucht 100 € einmal, wenn zu „erstattet“ später eine Gutschrift über alles kommt", async () => {
      const { id } = await s.verbinden("shopware", { belegart });
      const nurZustand = { zustand: "refunded" as const, erstattungen: [rueckzahlung(0, 5)] };
      await s.lauf(id, mitAnderer({}, 6));
      await s.lauf(id, mitAnderer(nurZustand, 5));
      await s.lauf(id, mitAnderer({ ...nurZustand, positionen: [becher, gutschrift(10_000, 4)] }, 4));
      expect(await gemindert()).toEqual([-10_000]);
      expect(await vomKonto()).toEqual([-10_000]);
      expect(await zugeordnet()).toEqual([["gebucht", true, ""]]);
    });

    it("bucht 100 € einmal, wenn der Zustand vor der Rückzahlung auf „erstattet“ steht", async () => {
      const { id } = await s.verbinden("shopware", { belegart });
      await s.lauf(id, mitAnderer({}, 6));
      await s.lauf(id, mitAnderer({ erstattungen: [rueckzahlung(10_000, 5, { laeuft: true })] }, 5));
      await s.lauf(id, mitAnderer({ erstattungen: [rueckzahlung(10_000, 5)] }, 4));
      expect(await gemindert()).toEqual([-10_000]);
      expect(await vomKonto()).toEqual([-10_000]);
      expect(await zugeordnet()).toEqual([["gebucht", true, ""]]);
    });

    it("bucht neben einer Gutschrift über 30 € auch eine Rückzahlung über 20 €, sobald es jemand bestätigt", async () => {
      const { id } = await s.verbinden("shopware", { belegart });
      await s.lauf(id, mitAnderer({ positionen: [becher, gutschrift(3000, 5)], erstattungen: [rueckzahlung(2000, 4)] }, 4));
      expect(await gemindert()).toEqual([-2000]);
      expect(await vomKonto()).toEqual([-2000]);
      const [offen, ...weitere] = await klaeren();
      expect(weitere).toEqual([]);
      expect(offen).toMatchObject({ art: "erstattung", brutto: -3000, wahl: "zusaetzlich", grund: expect.stringContaining("ob diese hier dazukommt") });
      await s.shops.vorgangEntscheiden(ACTOR, { id: offen!.id, aktion: "erneut" });
      await s.lauf(id, mitAnderer({ positionen: [becher, gutschrift(3000, 5)], erstattungen: [rueckzahlung(2000, 4)] }, 4));
      expect(await gemindert()).toEqual([-3000, -2000]);
      expect(await klaeren()).toEqual([]);
    });
  });

  it("fragt nach, wenn zu einer gebuchten Gutschrift eine Rückzahlung über einen anderen Betrag kommt", async () => {
    const { id } = await s.verbinden("shopware");
    await s.lauf(id, mitAnderer({ positionen: [becher, gutschrift(3000, 5)] }, 5));
    await s.lauf(id, mitAnderer({ positionen: [becher, gutschrift(3000, 5)], erstattungen: [rueckzahlung(2000, 4)] }, 4));
    expect(await gemindert()).toEqual([-3000]);
    expect(await vomKonto()).toEqual([-3000]);
    expect(await klaeren()).toMatchObject([{ art: "erstattung", brutto: -2000, wahl: "zusaetzlich" }]);
    const [lauf] = await sql`select meldung from abruf_laeufe where meldung like '%20,00%' order by gestartet_am desc limit 1`;
    expect(lauf!.meldung).toMatch(/Bestellung B-1001: Der Shop nennt 20,00.*Auf dem Verrechnungskonto stehen sie nicht/);
    // Danach sind auch die übrigen 50 € zurück, und Shopware sagt „erstattet“: Die Summe steht fest, nichts ist mehr unklar
    const alles = { positionen: [becher, gutschrift(3000, 5)], erstattungen: [rueckzahlung(2000, 4), { ...rueckzahlung(5000, 3), id: 78 }] };
    await s.lauf(id, mitAnderer(alles, 3));
    expect(await gemindert()).toEqual([-5000, -3000, -2000]);
    expect(await vomKonto()).toEqual([-5000, -3000, -2000]);
    expect(await klaeren()).toEqual([]);
  });

  it("sagt es, wenn der Shop eine gebuchte Erstattung nicht mehr nennt", async () => {
    const { id } = await s.verbinden("woocommerce");
    await s.lauf(id, mitAnderer({ erstattungen: [rueckzahlung(3000, 5)] }, 5));
    await s.lauf(id, mitAnderer({}, 4));
    expect(await klaeren()).toMatchObject([{ art: "bestellung", nummer: "B-1001", grund: expect.stringMatching(/nennt jetzt 0,00.*übernommen sind 30,00/) }]);
    expect(await gemindert()).toEqual([-3000]);
  });

  it("nimmt eine Anzahlung nicht als bezahlte Bestellung, weil ein Teil davon erstattet ist", async () => {
    // Von 100 € sind 40 € gezahlt und 10 € davon zurück
    const { id } = await s.verbinden("shopware");
    await s.lauf(id, [s.bestellung({ positionen: [becher], angezahlt: true, erstattungen: [rueckzahlung(1000, 4)] })]);
    expect(await sql`select id from invoices`).toEqual([]);
    expect(await sql`select id from bank_transactions`).toEqual([]);
    expect(await klaeren()).toMatchObject([{ art: "bestellung", status: "klaeren", brutto: 10_000, grund: expect.stringContaining("vorher ganz bezahlt") }]);
  });

  it("behält an einem Entwurf den Hinweis auf eine Erstattung ohne Betrag, bis er festgeschrieben ist", async () => {
    // 1.000 € an ein Unternehmen in Österreich, 200 € davon über PayPal zurück: Shopware sagt nur „teilweise erstattet“
    const wien = { land: "AT", plz: "1010", ort: "Wien", firma: "Café GmbH", ustId: "ATU12345675" };
    const auftrag = s.bestellung({ steuerart: "tax-free", kunde: wien, positionen: [{ name: "Maschine", brutto: 100_000, satz: 0 }] });
    const { id } = await s.verbinden("shopware");
    await s.lauf(id, [auftrag]);
    await s.lauf(id, [{ ...auftrag, zustand: "refunded_partially", erstattungen: [{ id: 51, am: vor(3), brutto: 20_000 }], geaendert: vor(3) }]);
    const [wartet] = await klaeren();
    expect(wartet).toMatchObject({ belegEntwurf: true, grund: expect.stringMatching(/§ 6a UStG.*den Betrag nennt er nicht/) });
    const { finalizeInvoice } = await import("../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../auswertungen/index.ts");
    await finalizeInvoice(ACTOR, wartet!.invoiceId!, kleinunternehmerStand);
    await s.lauf(id, []);
    expect(await sql`select gross::int, status from invoices`).toEqual([{ gross: 100_000, status: "final" }]);
    expect(await klaeren()).toMatchObject([{ status: "gebucht", grund: expect.stringContaining("den Betrag nennt er nicht") }]);
  });

  it("legt eine Bestellung mit Unmengen von Zeilen unter „Zu klären“ und übernimmt die übrigen", async () => {
    const { id } = await s.verbinden("shopware");
    const riesig = Array.from({ length: 1001 }, () => ({ name: "Schraube", brutto: 100, satz: 19 }));
    expect(await s.lauf(id, [s.bestellung({ positionen: riesig }), s.bestellung({ id: 1002, positionen: [becher] })])).toEqual({ fehler: [] });
    expect(await klaeren()).toMatchObject([{ nummer: "B-1001", brutto: 100_100, grund: expect.stringContaining("mehr als 1.000 Zeilen") }]);
    expect(await sql`select gross::int from invoices`).toEqual([{ gross: 10_000 }]);
  });
});
