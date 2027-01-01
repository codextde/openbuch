import { GlypheFehltError, RenderProcessError } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { shopAufbau } from "./test-shop.ts";

/* Endet der Render-Prozess, liegt es nicht an der Bestellung: Sie bleibt offen, und der nächste Lauf bucht sie */

const pdf = vi.hoisted(() => ({ fehler: null as Error | null }));
vi.mock("@haben/dokumente", async (original) => {
  const echt = await original<typeof import("@haben/dokumente")>();
  const oderFehler =
    <A extends unknown[], R>(setzen: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (pdf.fehler) throw pdf.fehler;
      return setzen(...args);
    };
  return { ...echt, blattPdf: oderFehler(echt.blattPdf), buildEInvoice: oderFehler(echt.buildEInvoice) };
});

const MELDUNG = "Rechnung konnte nicht erzeugt werden: Der Render-Prozess wurde unerwartet beendet.";

describe.skipIf(!testDatabaseUrl)("Webshop, wenn ein PDF nicht entsteht (Postgres)", { timeout: 120_000 }, () => {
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

  it.each(["rechnung", "sammel"] as const)("lässt die Bestellung offen und bucht sie im nächsten Lauf: %s", async (belegart) => {
    const { id } = await s.verbinden("woocommerce", { belegart });
    const amShop = async () => (await s.shops.shopUebersicht()).shops[0]!.letzterFehler;
    pdf.fehler = new RenderProcessError(MELDUNG);
    expect(await s.lauf(id, [s.bestellung()])).toEqual({ fehler: [MELDUNG] });
    expect(await s.vorgaenge()).toMatchObject([{ nummer: "B-1001", status: "offen" }]);
    expect(await amShop()).toBe(MELDUNG);
    pdf.fehler = null;
    expect(await s.lauf(id, [s.bestellung()])).toEqual({ fehler: [] });
    expect(await s.vorgaenge()).toMatchObject([{ nummer: "B-1001", status: "gebucht", gross: 3979, bezahlt: true }]);
    expect(await amShop()).toBe("");
    expect(await sql`select 1 from invoices`).toHaveLength(1);
  });

  it("nennt ein Zeichen ohne Glyphe an der Bestellung, statt es in jedem Lauf wieder zu versuchen", async () => {
    const { id } = await s.verbinden("woocommerce", { belegart: "rechnung" });
    pdf.fehler = new GlypheFehltError("Rechnungs-PDF konnte nicht erzeugt werden: Die Schrift enthält „東“ nicht.");
    await s.lauf(id, [s.bestellung()]);
    expect(await s.vorgaenge()).toMatchObject([{ nummer: "B-1001", status: "klaeren", grund: expect.stringContaining("Die Schrift enthält „東“ nicht") }]);
    pdf.fehler = null;
  });
});
