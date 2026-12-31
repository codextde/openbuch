import type { Testbestellung } from "@haben/import/testshop";
import { addDays } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR, shopAufbau, vor } from "./test-shop.ts";

/* Welche Bestellungen OpenBuch bei ePages findet, wenn andere Programme die Tage setzen, und wie der erste Abruf der Zahlungen vorankommt */
describe.skipIf(!testDatabaseUrl)("Abruf aus ePages (Postgres)", { timeout: 300_000 }, () => {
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

  const tag = (bestellung: Testbestellung, n: number): Testbestellung => ({ ...bestellung, bestellt: vor(n), geaendert: vor(n), bezahlt: vor(n) });
  const nummern = async () => (await s.vorgaenge()).map((v) => [v.nummer, v.status, v.bezahlt]);
  const stand = async () => new Date((await sql`select stand from openbuch_shops`)[0]!.stand as string).toISOString();

  it("holt weiter, obwohl eine Bestellung einen Versandtag in der Zukunft trägt", async () => {
    const { id } = await s.verbinden("epages");
    const erste = { ...tag(s.bestellung(), 8), verschickt: `${addDays(today(), 60)}T10:00:00Z` };
    await s.lauf(id, [erste]);
    expect(await stand()).toBe(new Date(vor(8)).toISOString());
    await s.lauf(id, [erste, tag(s.bestellung({ id: 1002 }), 4)]);
    expect(await nummern()).toEqual([
      ["B-1001", "gebucht", true],
      ["B-1002", "gebucht", true],
    ]);
  });

  it("bucht eine Zahlung und einen Versand, die ein anderes Programm auf einen früheren Tag setzt", async () => {
    const { id } = await s.verbinden("epages", { zeitpunkt: "versand" });
    const offen = { ...tag(s.bestellung(), 20), bezahlt: undefined };
    const andere = tag(s.bestellung({ id: 1002 }), 4);
    await s.lauf(id, [offen, andere]);
    // Vor dem Stand (vor vier Tagen), und auch vor dem Fenster, das die Zahlungen sonst noch einmal holen
    const bezahlt = { ...offen, bezahlt: vor(15) };
    await s.lauf(id, [bezahlt, andere]);
    expect(await sql`select id from invoices`).toEqual([]);
    await s.lauf(id, [
      { ...bezahlt, verschickt: vor(14) },
      { ...andere, verschickt: vor(5) },
    ]);
    expect(await nummern()).toEqual([
      ["B-1001", "gebucht", true],
      ["B-1002", "gebucht", true],
    ]);
    expect(await stand()).toBe(new Date(vor(4)).toISOString());
  });

  it("holt mit einem früheren Start auch, was es schon gesehen und übergangen hat", async () => {
    const { id } = await s.verbinden("epages", { ab: addDays(today(), -10) });
    const alt = tag(s.bestellung(), 20);
    await s.lauf(id, [alt]);
    expect(await nummern()).toEqual([]);
    await s.verbinden("epages", { id, ab: addDays(today(), -30) });
    await s.lauf(id, [alt]);
    expect(await nummern()).toEqual([["B-1001", "gebucht", true]]);
  });

  describe("der erste Abruf der Zahlungen in einem großen Shop", () => {
    /** Läuft wie der Zeitplan: ohne die Bestellungen, die ihren eigenen Stand haben */
    const verbindung = async () => {
      await s.verbinden("epages");
      return (await sql`select id from psp_connections`)[0]!.id as string;
    };
    const viele = (zahl: number) => Array.from({ length: zahl }, (_, i) => tag(s.bestellung({ id: 10_000 + i, gebuehr: 0 }), 5 + (i % 30)));
    const zaehlen = async () => (await sql`select count(*)::int as n, sum(amount)::int as summe from bank_transactions`)[0]!;
    const zustand = async () => (await sql`select fetch_from, last_sync_at, last_error from psp_connections`)[0]!;

    it("bleibt je Abruf unter der Grenze der Stunde und kommt mit 3.061 Bestellungen ans Ende", async () => {
      const psp = await verbindung();
      s.falsch.bestellungen = viele(3061);
      const anfragen = { zahl: 0 };
      s.falsch.stoerung = () => {
        anfragen.zahl++;
        return null;
      };
      const start = (await zustand()).fetch_from;
      const je: number[] = [];
      for (const erwartet of [1000, 2000, 3000]) {
        anfragen.zahl = 0;
        expect(await s.psp.abrufen(ACTOR, psp)).toMatchObject({
          error: null,
          complete: false,
          messages: expect.arrayContaining([expect.stringContaining("macht dort weiter")]),
        });
        je.push(anfragen.zahl);
        expect((await zaehlen()).n).toBe(erwartet);
        // Nicht gelungen: Der Zeitplan ruft in der nächsten Stunde weiter ab
        expect(await zustand()).toMatchObject({ fetch_from: start, last_sync_at: null, last_error: null });
      }
      anfragen.zahl = 0;
      expect(await s.psp.abrufen(ACTOR, psp)).toMatchObject({ error: null, complete: true });
      je.push(anfragen.zahl);
      expect(Math.max(...je)).toBeLessThan(2_200);
      expect(await zaehlen()).toEqual({ n: 3061, summe: 3061 * 3979 });
      expect((await zustand()).last_sync_at).not.toBeNull();
      anfragen.zahl = 0;
      await s.psp.abrufen(ACTOR, psp);
      expect(anfragen.zahl).toBeLessThan(80);
    });

    it("behält, was es gelesen hat, wenn der Shop mittendrin abweist, und holt es nicht noch einmal", async () => {
      const psp = await verbindung();
      s.falsch.bestellungen = viele(200);
      const einzeln: string[] = [];
      const grenze = { ab: 120 };
      s.falsch.stoerung = (url) => {
        if (!/\/orders\/\d+$/.test(url.pathname)) return null;
        if (einzeln.length >= grenze.ab)
          return new Response("", { status: 429, headers: { "x-rate-limit-reset": new Date(Date.now() + 3_000_000).toISOString() } });
        einzeln.push(url.pathname);
        return null;
      };
      const erster = await s.psp.abrufen(ACTOR, psp);
      expect(erster).toMatchObject({
        error: null,
        complete: false,
        messages: expect.arrayContaining([expect.stringContaining("nimmt gerade keine Anfragen mehr an")]),
      });
      expect((await zaehlen()).n).toBe(100);
      grenze.ab = 1_000;
      einzeln.length = 0;
      expect(await s.psp.abrufen(ACTOR, psp)).toMatchObject({ error: null, complete: true });
      expect((await zaehlen()).n).toBe(200);
      expect(einzeln).toHaveLength(100);
    });
  });
});
