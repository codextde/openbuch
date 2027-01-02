import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pliantBuchungId } from "@haben/import/pliant-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { attrappenEinhaengen, firmaAnlegen, GEHT_AUF, pliantBuchung as buchung, pliantWelt, tagVor } from "./test-karten.ts";

/* Pliant gegen Postgres: Buchungen, die das Guthaben nicht oder anders belegt, Entscheidungen dazu und Nachträge */

const aufladung = (betrag: number, tage = 30) => buchung(1, "BILL_PAYMENT/TOPUP", betrag, tage);
const kennung = (nummer: number) => pliantBuchungId({ nummer });

describe.skipIf(!testDatabaseUrl)("Guthaben als Richter bei Pliant (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    attrappenEinhaengen(psp);
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  const welt = (teile: Parameters<typeof pliantWelt>[2]) => pliantWelt(psp, sql, teile);
  const betraege = async (w: ReturnType<typeof welt>) => Object.values(await w.umsaetze());

  it("lässt warten, was das Guthaben anders zeigt, und nennt einen Betrag dagegen als Differenz", async () => {
    const w = welt({ buchungen: [aufladung(1_000_000, 5), buchung(2, "TRANSACTION/PURCHASE", -500, 4, { genannt: -700, haendler: "Tankstelle" })] });
    expect(await w.verbindeUndRufeAb(8)).toMatchObject({ error: null, added: 1, complete: false });
    expect(await w.wartend()).toEqual([["einzeln", -500, { [kennung(2)]: -500 }]]);
    // Gegen das Guthaben lässt es sich eintragen, aber nicht still
    const falsch = await w.entscheideUndRufeAb({ [kennung(2)]: -700 });
    expect([falsch.added, await w.vergleich()]).toEqual([1, { fehlt: 200, differenz: 200, wartend: 0 }]);
    expect(await w.entscheideUndRufeAb({ [kennung(2)]: -500 })).toMatchObject({ error: null, added: 1, complete: true });
    expect(await w.vergleich()).toEqual(GEHT_AUF);

    // Überweisung hinaus, der Betrag ohne Minus, dazu Kosten
    w.a.buchungen.push(buchung(3, "EXTERNAL_TRANSFER", -501_000, 0, { genannt: 500_000 }), buchung(4, "TRANSACTION/PURCHASE", -900, 0));
    expect(await w.abrufen()).toMatchObject({ error: null, added: 1, complete: false });
    expect(await w.entscheideUndRufeAb({ [kennung(3)]: -501_000 })).toMatchObject({ error: null, added: 1, complete: true });
    expect([(await betraege(w)).toSorted((a, b) => a - b), await w.vergleich()]).toEqual([[-501_000, -900, -500, 1_000_000], GEHT_AUF]);
  }, 120_000);

  it("behält die Differenz, wenn jemand eine solche Buchung auslässt, bis er den Betrag einträgt", async () => {
    const w = welt({ buchungen: [aufladung(100_000, 5)] });
    await w.verbindeUndRufeAb(8);
    w.a.buchungen.push(buchung(2, "TRANSACTION/PURCHASE", -500, 0, { genannt: -700 }));
    await w.abrufen();
    await w.entscheideUndRufeAb({ [kennung(2)]: 0 });
    expect(await w.vergleich()).toEqual({ fehlt: -500, differenz: -500, wartend: 0 });
    await w.trageEin(-500);
    expect(await w.vergleich()).toEqual(GEHT_AUF);
    w.a.buchungen.push(buchung(3, "TRANSACTION/PURCHASE", -80, 0));
    expect(await w.abrufen()).toMatchObject({ added: 1, complete: true, messages: [] });
    expect(await w.vergleich()).toEqual(GEHT_AUF);
  }, 120_000);

  it("übernimmt eine Gutschrift auf einen Kauf so, wie das Guthaben sie zeigt, ohne zu fragen", async () => {
    const w = welt({ buchungen: [aufladung(100_000), buchung(2, "TRANSACTION/PURCHASE", -5_000, 20), buchung(3, "TRANSACTION/PURCHASE", 2_000, 2)] });
    expect(await w.verbindeUndRufeAb(5)).toMatchObject({ error: null, added: 1, complete: true });
    w.a.buchungen.push(buchung(4, "TRANSACTION/PURCHASE", -700, 0));
    expect(await w.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect([await betraege(w), await w.vergleich()]).toEqual([[2_000, -700], GEHT_AUF]);
    const [zeile] = await sql`select purpose from bank_transactions where bank_account_id = ${await w.kontoId()} and amount = 2000`;
    expect(zeile!.purpose).toBe("Kartenzahlung, gutgeschrieben");
  }, 120_000);

  it("nimmt eine nachgetragene Buchung mit altem Tag und nennt eine vor dem ersten Tag, bis er zurückgeht", async () => {
    const w = welt({ buchungen: [aufladung(100_000), buchung(2, "TRANSACTION/PURCHASE", -1_000, 15), buchung(3, "TRANSACTION/PURCHASE", -900, 3)] });
    await w.verbindeUndRufeAb(6);
    w.a.buchungen.push(buchung(4, "TRANSACTION/PURCHASE", -40, 5));
    expect(await w.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    w.a.buchungen.push(buchung(5, "TRANSACTION/PURCHASE", -2_500, 8));
    for (const _ of [1, 2]) {
      const ergebnis = await w.abrufen();
      expect([ergebnis.added, ergebnis.messages.join(" ")]).toEqual([0, expect.stringContaining("Liegt vor dem ersten Tag des Abrufs")]);
      expect(await w.vergleich()).toEqual({ fehlt: -2_500, differenz: 0, wartend: 0 });
    }
    expect(await w.anfang()).toEqual([[tagVor(7), 99_000]]);
    await w.verbinden(20);
    expect(await w.abrufen()).toMatchObject({ error: null, added: 2, complete: true });
    expect([await betraege(w), (await w.anfang()).at(-1), await w.vergleich()]).toEqual([[-1_000, -2_500, -40, -900], [tagVor(21), 100_000], GEHT_AUF]);
    expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true, messages: [] });
  }, 120_000);

  it("lässt ohne Guthaben je Buchung alles warten und nimmt dann, was entschieden ist", async () => {
    const w = welt({ ohneGuthaben: true, buchungen: [aufladung(100_000, 4), buchung(2, "TRANSACTION/PURCHASE", -5_000, 3), buchung(3, "NEUES", -400, 2)] });
    expect(await w.verbindeUndRufeAb(6)).toMatchObject({ error: null, added: 0, complete: false });
    expect(await w.wartend()).toEqual([["erste", null, { [kennung(1)]: 100_000, [kennung(2)]: -5_000, [kennung(3)]: null }]]);
    expect(await w.entscheideUndRufeAb({ [kennung(1)]: 100_000, [kennung(2)]: -5_000, [kennung(3)]: 400 })).toMatchObject({ added: 3, complete: true });
    expect(await w.entscheideUndRufeAb({ [kennung(3)]: -400 })).toMatchObject({ error: null, added: 1, complete: true });
    expect(await betraege(w)).toEqual([100_000, -5_000, -400]);
    // Ohne Guthaben gibt es nichts zu vergleichen
    expect(await w.karte()).toMatchObject({ guthaben: null, differenz: null });
  }, 120_000);

  it("übernimmt nichts, wenn Pliant nach einer vollen Seite nicht sagt, ob noch eine kommt", async () => {
    const w = welt({ buchungen: [aufladung(10_000_000, 4), ...Array.from({ length: 599 }, (_, i) => buchung(i + 2, "TRANSACTION/PURCHASE", -100 - i, 4))] });
    await w.verbinden(6);
    const { antwort } = w.schnittstelle;
    w.schnittstelle.antwort = async (anfrage) => {
      const r = await antwort(anfrage);
      if (!anfrage.url.includes("/account-entries")) return r;
      const { hasNextPage: _, ...rest } = (await r.json()) as Record<string, unknown>;
      return Response.json(rest);
    };
    expect(await w.abrufen()).toMatchObject({ added: 0, error: expect.stringContaining("ob nach dieser Seite noch etwas kommt") });
    w.schnittstelle.antwort = antwort;
    expect(await w.abrufen()).toMatchObject({ error: null, added: 600, complete: true });
    expect(await w.vergleich()).toEqual(GEHT_AUF);
  }, 120_000);
});
