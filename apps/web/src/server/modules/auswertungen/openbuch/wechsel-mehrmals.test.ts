import { ACCOUNTS, KAPITAL_KONTEN, type Kontenrahmen, wirtschaftsjahrZu } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { today } from "../../../today.ts";

/*
 * Mehrere Wechsel des Kontenrahmens in verschiedenen Jahren: Jeder behält seine Zuordnung der Bestände. Die Datenbank lässt nur den
 * Wechsel des laufenden Jahres zu; die früheren stellt der Test deshalb ohne Trigger her.
 */
describe.skipIf(!testDatabaseUrl)("Kontenrahmen mehrmals wechseln (Postgres)", () => {
  let sql: postgres.Sql;
  let a: typeof import("../index.ts");
  let buch: typeof import("../../buchhaltung/index.ts");
  let withActor: typeof import("../../../db/actor.ts").withActor;
  const actor = "test:wechsel";
  const heute = today();
  const { jahr } = wirtschaftsjahrZu(heute, { beginnMonat: 1 });
  const KAPITAL = { SKR03: KAPITAL_KONTEN.SKR03.gezeichnet, SKR04: KAPITAL_KONTEN.SKR04.gezeichnet };

  beforeAll(async () => {
    sql = await setupTestDb();
    a = await import("../index.ts");
    buch = await import("../../buchhaltung/index.ts");
    ({ withActor } = await import("../../../db/actor.ts"));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_kontenrahmen_vortraege, openbuch_kontenrahmen_konten, own_accounts, year_closings, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, rechtsform, kontenrahmen, versteuerung, einkunftsart, datev_berater_nr, datev_mandant_nr)
      values (1, 'Nordlicht', 'gmbh', 'SKR03', 'soll', 'gewerbe', '1001', '1')`;
  });

  const buche = (date: string, zeilen: [konto: string, saldo: number][]) =>
    withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        ...{ date, description: "Test", sourceType: "manuell", sourceId: crypto.randomUUID() },
        lines: zeilen.map(([account, saldo]) => ({ account, debit: Math.max(saldo, 0), credit: Math.max(-saldo, 0), taxCode: null })),
      }),
    );
  const zeile = (ab: number, von: Kontenrahmen, konto: string, neu: string, saldo: number) =>
    sql`insert into openbuch_kontenrahmen_vortraege (ab, von, konto, neues_konto, saldo, created_by) values (${`${ab}-01-01`}, ${von}, ${konto}, ${neu}, ${saldo}, ${actor})`;
  /** Ein Wechsel in einem früheren Jahr, mit seiner Zuordnung */
  const frueherGewechselt = (ab: number, von: Kontenrahmen, konten: [konto: string, neu: string][]) =>
    ohneTrigger(sql, async (tx) => {
      await tx`update company set kontenrahmen = ${von === "SKR03" ? "SKR04" : "SKR03"}`;
      for (const [konto, neu] of konten)
        await tx`insert into openbuch_kontenrahmen_vortraege (ab, von, konto, neues_konto, saldo, created_by) values (${`${ab}-01-01`}, ${von}, ${konto}, ${neu}, 0, ${actor})`;
    });
  const eroeffnung = async (j: number) =>
    Object.fromEntries(
      (await buch.saldenliste(buch.ledgerRange({ beginnMonat: 1 }, j), {})).filter((z) => z.eroeffnung !== 0).map((z) => [z.account, z.eroeffnung]),
    );
  const bankAn = (j: number, kr: Kontenrahmen, konto: string, betrag: number) =>
    buche(`${j}-03-01`, [
      [ACCOUNTS[kr].bank, betrag],
      [konto, -betrag],
    ]);

  it("ein späterer Wechsel mit anderer Wahl ändert frühere Jahre nicht: 1.000,00 € auf 1700, erst 3500, dann 3501", async () => {
    await bankAn(jahr - 3, "SKR03", KAPITAL.SKR03, 2_500_000);
    await bankAn(jahr - 3, "SKR03", "1700", 100_000);
    await frueherGewechselt(jahr - 2, "SKR03", [["1700", "3500"]]);
    await bankAn(jahr - 2, "SKR04", KAPITAL.SKR04, 100);
    const damals = await eroeffnung(jahr - 2);
    expect(damals).toEqual({ "1800": 2_600_000, [KAPITAL.SKR04]: -2_500_000, "3500": -100_000 });
    await frueherGewechselt(jahr - 1, "SKR04", [["3500", "1700"]]);
    await bankAn(jahr - 1, "SKR03", KAPITAL.SKR03, 100);
    for (const j of [jahr - 3, jahr - 2, jahr - 1]) await sql`insert into year_closings (year) values (${j})`;

    await a.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {}, bestaende: { "1700": "3501" } }, heute);
    expect(await eroeffnung(jahr - 2)).toEqual(damals);
    expect(await eroeffnung(jahr)).toEqual({ "1800": 2_600_200, [KAPITAL.SKR04]: -2_500_200, "3501": -100_000 });
  });

  it("eine Zuordnung für später oder in ein gebuchtes Jahr nimmt die Datenbank nicht an und die Bücher lesen sie nicht", async () => {
    await bankAn(jahr - 1, "SKR03", KAPITAL.SKR03, 2_500_000);
    await zeile(jahr, "SKR03", "1200", "1800", 2_500_000);
    await expect(sql`update openbuch_kontenrahmen_vortraege set ab = ${`${jahr - 1}-01-01`}`).rejects.toThrow("steht fest");
    await expect(zeile(jahr + 1, "SKR03", KAPITAL.SKR03, KAPITAL.SKR04, -2_500_000)).rejects.toThrow("nicht erst zum");
    await expect(sql`update openbuch_kontenrahmen_vortraege set ab = ${`${jahr + 1}-01-01`}`).rejects.toThrow("nicht erst zum");
    await ohneTrigger(sql, async (tx) => {
      await tx`update company set kontenrahmen = 'SKR04'`;
    });
    await bankAn(jahr, "SKR04", KAPITAL.SKR04, 100);
    // Auch an der Datenbank vorbei: 25.000,00 € bleiben auf 1800
    await frueherGewechselt(jahr + 1, "SKR03", [["1200", "1810"]]);
    expect(await eroeffnung(jahr)).toEqual({ "1800": 2_500_000, [KAPITAL.SKR04]: -2_500_000 });
  });

  it("das erste Jahr nach dem Wechsel hat Eröffnungswerte für DATEV, andere Jahre mit Bilanz nicht", async () => {
    await bankAn(jahr - 1, "SKR03", KAPITAL.SKR03, 2_500_000);
    await sql`insert into year_closings (year) values (${jahr - 1})`;
    const nichtJetzt = "nur für das erste Jahr nach einem Wechsel";
    await expect(a.datevEroeffnungswerte(jahr, new Date())).rejects.toThrow(nichtJetzt);
    await a.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {}, bestaende: {} }, heute);
    const { bytes } = await a.datevEroeffnungswerte(jahr, new Date());
    const saetze = new TextDecoder("windows-1252").decode(bytes).split("\r\n").slice(2).filter(Boolean);
    expect(saetze.map((s) => s.split(";").filter((_, i) => [0, 1, 6, 7, 9].includes(i)))).toEqual([
      ["25000,00", '"S"', "1800", "9000", "0101"],
      ["25000,00", '"S"', "9000", "2900", "0101"],
    ]);
    expect((await a.datevOffenes(jahr)).eroeffnungswerte).toBe(true);
    expect((await a.datevOffenes(jahr - 1)).eroeffnungswerte).toBe(false);
    await expect(a.datevEroeffnungswerte(jahr - 1, new Date())).rejects.toThrow(nichtJetzt);
  });
});
