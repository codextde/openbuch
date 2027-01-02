import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pliantClient } from "@haben/import";
import {
  PLIANT_KONTO,
  pliantAntwort,
  type PliantAttrappe,
  pliantAttrappe,
  pliantBuchungId,
  pliantFetch,
  type PliantTestbuchung,
} from "@haben/import/pliant-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firmaAnlegen, kartenVerbindung, tagVor } from "./test-karten.ts";

/* Pliant gegen Postgres: Buchungen, die das Guthaben nicht oder anders belegt, Antworten dazu und Nachträge */

const buchung = (nummer: number, art: string, wirkung: number, tage: number, teile: Partial<PliantTestbuchung> = {}): PliantTestbuchung => ({
  ...{ nummer, art, wirkung, tag: tagVor(tage) },
  ...teile,
});
const aufladung = (betrag: number, tage = 30) => buchung(1, "BILL_PAYMENT/TOPUP", betrag, tage);
const kennung = (nummer: number) => pliantBuchungId({ nummer });

describe.skipIf(!testDatabaseUrl)("Antworten und Nachträge bei Pliant (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  // let: was Pliant gerade liefert
  let pliant: PliantAttrappe = pliantAttrappe();
  let holen: typeof fetch | null = null;
  let k: ReturnType<typeof kartenVerbindung>;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    holen = null;
    k = kartenVerbindung(psp, "pliant");
    psp.pliantZugriff.client = ({ clientId, clientSecret }) =>
      pliantClient({ zugang: { clientId, clientSecret }, fetch: holen ?? pliantFetch(pliant), sleep: async () => {} });
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  const verbinden = (tage: number, id?: string) =>
    psp.speichereVerbindung(ACTOR, {
      ...{ ...(id ? { id } : {}), provider: "pliant", name: "Pliant", eingabe: id ? {} : { clientId: pliant.clientId, clientSecret: pliant.clientSecret } },
      ...{ config: { kartenkonto: "" }, fetchFrom: tagVor(tage), rhythmus: "taeglich" },
    });
  const beantworte = (antwort: Parameters<typeof psp.beantworteBuchungen>[3]) => psp.beantworteBuchungen(ACTOR, "pliant", PLIANT_KONTO, antwort);
  const offen = async () =>
    (
      await sql`select amount::int as betrag, purpose from bank_transactions t where not haben_bank_neutralized(t.id) order by booking_date, created_at, amount desc`
    ).map((u) => `${u.betrag} ${u.purpose}`);
  const anfang = async () => (await sql`select cutoff::text as tag, amount::int as betrag from bank_opening_balances order by created_at desc limit 1`)[0];

  it("lässt warten, was das Guthaben anders zeigt, und nimmt nur die Antwort an, die zum Guthaben passt", async () => {
    pliant = pliantAttrappe({ buchungen: [aufladung(1_000_000, 5), buchung(2, "TRANSACTION/PURCHASE", -500, 4, { genannt: -700, haendler: "Tankstelle" })] });
    await verbinden(8);
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: false });
    expect((await k.karte()).wartend).toMatchObject([
      { braucht: "guthaben", ids: [kennung(2)], zeilen: [{ genannt: -700, unterschied: -500, name: "Tankstelle" }] },
    ]);
    await expect(beantworte({ ids: [kennung(2)], richtung: 1 })).rejects.toThrow("andersherum verändert");
    await beantworte({ ids: [kennung(2)], richtung: -1 });
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });

    // Überweisung hinaus, der Betrag ohne Minus, dazu Kosten: Die Antwort von eben gilt nicht für sie
    pliant.buchungen.push(buchung(3, "EXTERNAL_TRANSFER", -501_000, 0, { genannt: 500_000 }), buchung(4, "TRANSACTION/PURCHASE", -900, 0));
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: false });
    expect((await k.karte()).wartend).toMatchObject([{ braucht: "guthaben", ids: [kennung(3)] }]);
    await beantworte({ ids: [kennung(3)], richtung: -1 });
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect((await offen()).map((u) => Number(u.split(" ")[0]))).toEqual([1_000_000, -500, -900, -501_000]);
    expect(await k.karte()).toMatchObject({ wartend: [], guthaben: { betrag: 497_600 }, inOpenBuch: 497_600 });
  }, 120_000);

  it("übernimmt eine Gutschrift auf einen Kauf so, wie das Guthaben sie zeigt, ohne zu fragen", async () => {
    pliant = pliantAttrappe({ buchungen: [aufladung(100_000), buchung(2, "TRANSACTION/PURCHASE", -5_000, 20), buchung(3, "TRANSACTION/PURCHASE", 2_000, 2)] });
    await verbinden(5);
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    pliant.buchungen.push(buchung(4, "TRANSACTION/PURCHASE", -700, 0));
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await offen()).toEqual(["2000 Kartenzahlung, gutgeschrieben", "-700 Kartenzahlung"]);
    expect(await k.karte()).toMatchObject({ frage: null, wartend: [], guthaben: { betrag: 96_300 }, inOpenBuch: 96_300 });
  }, 120_000);

  it("nimmt eine nachgetragene Buchung mit altem Tag und hält den Stand gleich", async () => {
    pliant = pliantAttrappe({ buchungen: [aufladung(100_000), buchung(2, "TRANSACTION/PURCHASE", -5_000, 15)] });
    await verbinden(20);
    await k.abrufen();
    pliant.buchungen.push(buchung(3, "TRANSACTION/PURCHASE", -2_500, 10));
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await k.karte()).toMatchObject({ guthaben: { betrag: 92_500 }, inOpenBuch: 92_500 });
  }, 120_000);

  it("holt ältere Umsätze, wenn der erste Tag später zurückgeht, und zieht den Anfangsbestand mit", async () => {
    pliant = pliantAttrappe({ buchungen: [aufladung(100_000), buchung(2, "TRANSACTION/PURCHASE", -5_000, 15), buchung(3, "TRANSACTION/PURCHASE", -900, 3)] });
    await verbinden(6);
    expect(await k.abrufen()).toMatchObject({ added: 1 });
    expect(await anfang()).toEqual({ tag: tagVor(7), betrag: 95_000 });
    await verbinden(20, (await k.verbindung()).id);
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await offen()).toEqual(["-5000 Kartenzahlung", "-900 Kartenzahlung"]);
    expect(await anfang()).toEqual({ tag: tagVor(21), betrag: 100_000 });
    expect(await k.karte()).toMatchObject({ guthaben: { betrag: 94_100 }, inOpenBuch: 94_100 });
    expect(await k.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);

  it("fragt ohne Guthaben nach der Art, die Pliant nicht beschreibt, und dreht die Antwort wieder um", async () => {
    pliant = pliantAttrappe({
      ohneGuthaben: true,
      buchungen: [aufladung(100_000, 4), buchung(2, "TRANSACTION/PURCHASE", -5_000, 3), buchung(3, "NEUES", -400, 2)],
    });
    await verbinden(6);
    expect(await k.abrufen()).toMatchObject({ error: null, added: 2, complete: false });
    const [gruppe] = (await k.karte()).wartend;
    expect(gruppe).toMatchObject({ braucht: "art", anzahl: 1 });
    await beantworte({ art: gruppe!.art, richtung: 1 });
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect((await offen()).at(-1)).toMatch(/^400 /);
    expect(await beantworte({ art: gruppe!.art, richtung: -1 })).toEqual({ hindernisse: [], umgedreht: 1 });
    expect((await offen()).some((u) => u.startsWith("-400 "))).toBe(true);
    expect(await k.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);

  it("übernimmt nichts, wenn Pliant nach einer vollen Seite nicht sagt, ob noch eine kommt", async () => {
    pliant = pliantAttrappe({
      buchungen: [aufladung(10_000_000, 4), ...Array.from({ length: 599 }, (_, i) => buchung(i + 2, "TRANSACTION/PURCHASE", -100 - i, 4))],
    });
    await verbinden(6);
    holen = (async (adresse: string, init?: RequestInit) => {
      const antwort = await pliantAntwort(pliant, new Request(adresse, init));
      if (!adresse.includes("/account-entries")) return antwort;
      const { hasNextPage: _, ...rest } = (await antwort.json()) as Record<string, unknown>;
      return Response.json(rest);
    }) as unknown as typeof fetch;
    expect(await k.abrufen()).toMatchObject({ added: 0, error: expect.stringContaining("ob nach dieser Seite noch etwas kommt") });
    holen = null;
    expect(await k.abrufen()).toMatchObject({ error: null, added: 600, complete: true });
  }, 120_000);
});
