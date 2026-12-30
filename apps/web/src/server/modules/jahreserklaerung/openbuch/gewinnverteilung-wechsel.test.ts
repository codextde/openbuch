import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { TEST_KONTEN, type Testgesellschaft, testgesellschaft } from "../../../test-gesellschaft.ts";

const heute = "2029-02-01";
const k = TEST_KONTEN.SKR03;

/** Schlüssel über mehrere Jahre: Wechsel der Gesellschafter, Reihenfolge der Jahre, Zielkonten, Verhältnis der Einlagen */
describe.skipIf(!testDatabaseUrl)("Gewinnverteilung über mehrere Jahre (Postgres)", () => {
  let sql: postgres.Sql;
  let g: Testgesellschaft;

  beforeAll(async () => {
    sql = await setupTestDb();
    g = await testgesellschaft(sql);
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await g.leere();
  });

  const gewinn = (year: number, cent: number) => g.buche(`${year}-06-30`, k.bank, k.erloes, cent);
  const verlust = (year: number, cent: number) => g.buche(`${year}-06-30`, k.aufwand, k.bank, cent);
  const anteile = async (year: number) => (await g.jahr.verteilung(year)).rows.map((r) => [r.number, r.anteil.gesamt]);

  it("übernimmt vereinbarte Anteile nicht, wenn die Personen gewechselt haben", async () => {
    await g.firma("ohg", "SKR03");
    await g.person(1, "Anna", { bis: "2026-12-31" });
    await g.person(2, "Ben");
    await g.person(3, "Clara", { von: "2027-01-01" });
    await g.jahr.verteilungSpeichern(g.actor, {
      year: 2026,
      regel: { zins: 0, zinsBasis: "fest", nurAusGewinn: true, gewinnVollhafter: "variabel", gewinnTeilhafter: "variabel", verlustkonto: false },
      vorab: [
        { partner: 1, art: "taetigkeit", betrag: 1_000_00 },
        { partner: 2, art: "taetigkeit", betrag: 2_000_00 },
      ],
      schluessel: [
        { partnerNumber: 1, weight: 70 },
        { partnerNumber: 2, weight: 30 },
      ],
    });
    await gewinn(2026, 13_000_00);
    await gewinn(2027, 12_000_00);
    expect(await anteile(2026)).toEqual([
      [1, 8_000_00],
      [2, 5_000_00],
    ]);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    const offen = await g.jahr.verteilung(2027);
    expect(offen).toMatchObject({ quelle: "offen", gewichtSumme: 0 });
    expect(offen.rows.map((r) => r.number)).toEqual([2, 3]);
    expect(offen.vertrag.vorab.map((v) => v.partner)).toEqual([2]);
    await expect(g.jahr.verteilungBuchen(g.actor, 2027, heute)).rejects.toThrow("Der Kreis der Gesellschafter hat sich geändert");
    await g.jahr.saveGbrGewerbesteuerAngaben(g.actor, 2027, { hebesatz: 400, verlustvortrag: 0, kuerzungen: 0, gewstBescheid: null } as never);
    const steuern = await g.jahr.gesellschafterSteuern(2027);
    expect(steuern.rows.map((r) => [r.gewinnanteil, r.gewst])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);

    await g.verteilung(2027, { 2: 1, 3: 1 });
    await g.jahr.verteilungBuchen(g.actor, 2027, heute);
    expect(await anteile(2027)).toEqual([
      [2, 6_000_00],
      [3, 6_000_00],
    ]);
    // 2028 sind es wieder dieselben
    expect((await g.jahr.verteilung(2028)).quelle).toBe("vorjahr");
  });

  it("rechnet die gesetzliche Verteilung jedes Jahr mit den Personen des Jahres und lässt gebuchte Jahre stehen", async () => {
    await g.firma("ohg", "SKR03");
    await g.person(1, "Anna", { bis: "2026-12-31" });
    await g.person(2, "Ben");
    await gewinn(2026, 10_000_00);
    await gewinn(2027, 10_000_00);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    await g.person(3, "Clara");
    expect(await g.jahr.verteilung(2026)).toMatchObject({ quelle: "koepfe", gebucht: { aktuell: true } });
    expect((await g.jahr.verteilung(2026)).rows.map((r) => r.gewicht)).toEqual([1, 1, 0]);
    expect(await g.jahr.verteilung(2027)).toMatchObject({ quelle: "koepfe" });
    expect(await anteile(2027)).toEqual([
      [2, 5_000_00],
      [3, 5_000_00],
    ]);
  });

  it("verlangt die Jahre der Reihe nach und erkennt eine spätere Rücknahme", async () => {
    await g.firma("kg", "SKR03");
    await g.person(1, "Vera Vollhaft");
    await g.person(2, "Karla Kommanditistin", { einlage: 20_000_00, haftsumme: 20_000_00 });
    await g.verteilung(2026, { 1: 0, 2: 1 }, { gewinnTeilhafter: "darlehen" });
    await verlust(2026, 10_000_00);
    await gewinn(2027, 30_000_00);
    expect((await g.jahr.verteilung(2027)).fruehereOffen).toBe(-10_000_00);
    await expect(g.jahr.verteilungBuchen(g.actor, 2027, heute)).rejects.toThrow(/10\.000,00.€ Verlust noch nicht verteilt/);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    await g.jahr.verteilungBuchen(g.actor, 2027, heute);
    const beide = await g.jahr.verteilung(2027);
    expect(beide.rows[1]?.ziele).toEqual({ verlust: 10_000_00, darlehen: 20_000_00 });
    expect(beide).toMatchObject({ fruehereOffen: 0, gebucht: { aktuell: true } });
    await g.jahr.verteilungZuruecknehmen(g.actor, 2026);
    expect(await g.jahr.verteilung(2027)).toMatchObject({ fruehereOffen: -10_000_00, gebucht: { betrag: 30_000_00, aktuell: false } });
  });

  it("bemerkt ein anderes Zielkonto im Vertrag nach dem Buchen", async () => {
    await g.firma("ohg", "SKR03");
    await g.person(1, "Anna");
    await g.person(2, "Ben");
    await g.verteilung(2026, { 1: 1, 2: 1 });
    await gewinn(2026, 10_000_00);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    expect((await g.jahr.verteilung(2026)).gebucht?.aktuell).toBe(true);
    await g.verteilung(2026, { 1: 1, 2: 1 }, { gewinnVollhafter: "darlehen" });
    expect((await g.jahr.verteilung(2026)).gebucht?.aktuell).toBe(false);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    expect((await g.jahr.verteilung(2026)).gebucht?.aktuell).toBe(true);
  });

  it("verteilt nach den Einlagen, sobald eine vereinbart ist, auch bei krummen Beträgen", async () => {
    await g.firma("gmbh_co_kg", "SKR03");
    await g.person(1, "Nordlicht Verwaltungs GmbH");
    await g.person(2, "Karla Kommanditistin", { einlage: 10_000_00, haftsumme: 10_000_00 });
    await gewinn(2026, 9_000_00);
    expect(await g.jahr.verteilung(2026)).toMatchObject({ quelle: "einlagen" });
    expect(await anteile(2026)).toEqual([
      [1, 0],
      [2, 9_000_00],
    ]);
    await g.person(3, "Kurt Kommanditist", { einlage: 5_000_01, haftsumme: 5_000_00 });
    expect(await anteile(2026)).toEqual([
      [1, 0],
      [2, 6_000_00],
      [3, 3_000_00],
    ]);
  });
});
