import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { TEST_KONTEN, type Testgesellschaft, testgesellschaft } from "../../../test-gesellschaft.ts";

const heute = "2029-02-01";

/** § 15a EStG und § 172 Abs. 4 HGB aus dem Journal: Rückzahlung des Festkapitals und nachträglich zugeordnete Entnahmen */
describe.skipIf(!testDatabaseUrl)("Haftung und Verluste der Kommanditisten (Postgres)", () => {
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

  const karla = async (year: number) => (await g.jahr.gesellschafterSteuern(year)).rows.find((r) => r.number === 2)?.verlust?.aufstellung;

  it.each(["SKR03", "SKR04"] as const)("%s: Festkapital aufs Verrechnungskonto umgebucht und ausgezahlt", async (kr) => {
    const k = TEST_KONTEN[kr];
    await g.firma("kg", kr);
    await g.person(1, "Vera Vollhaft");
    await g.person(2, "Karla Kommanditistin", { einlage: 100_000_00, haftsumme: 100_000_00 });
    await g.einzahlen(kr, 2, 100_000_00, heute);
    await g.verteilung(2026, { 1: 0, 2: 1 });
    await g.buche("2026-06-30", k.aufwand, k.bank, 150_000_00);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    expect(await karla(2026)).toMatchObject({ ausgleichsfaehig: 100_000_00, nichtAusgleichsfaehig: 50_000_00, haftung: { offen: 0 } });

    await g.jahr.kapitalUmbuchen(g.actor, { partnerNumber: 2, date: "2027-03-01", von: "fest", nach: "darlehen", amount: 40_000_00 }, heute);
    const umgebucht = await karla(2027);
    await g.buche("2027-03-02", k.entnahme, k.bank, 40_000_00, 2);
    expect(umgebucht).toMatchObject({
      kapital: { anfang: -50_000_00, ende: -90_000_00 },
      einlageminderung: 0,
      haftung: { geleistet: 100_000_00, wiederaufgelebt: 40_000_00, offen: 40_000_00 },
    });
    // Die Auszahlung vom Verrechnungskonto ändert daran nichts mehr
    expect(await karla(2027)).toEqual(umgebucht);

    await g.buche("2028-06-30", k.aufwand, k.bank, 100_000_00);
    await g.jahr.verteilungBuchen(g.actor, 2028, heute);
    expect(await karla(2028)).toMatchObject({
      ausgleichsfaehig: 0,
      nichtAusgleichsfaehig: 100_000_00,
      verrechenbar: { anfang: 50_000_00, ende: 150_000_00 },
      haftung: { wiederaufgelebt: 40_000_00, offen: 40_000_00 },
    });
  });

  it.each(["SKR03", "SKR04"] as const)("%s: eine später zugeordnete Entnahme zählt wie eine, bei der die Person gewählt war", async (kr) => {
    const k = TEST_KONTEN[kr];
    const { ebilanzDaten } = await import("../ebilanz.ts");
    const verlauf = async (nachtraeglich: boolean) => {
      await g.leere();
      await g.firma("gmbh_co_kg", kr);
      await g.person(1, "Nordlicht Verwaltungs GmbH");
      await g.person(2, "Karla Kommanditistin", { einlage: 30_000_00, haftsumme: 30_000_00 });
      await g.person(3, "Kurt Kommanditist", { einlage: 10_000_00, haftsumme: 10_000_00 });
      await g.einzahlen(kr, 2, 30_000_00, heute);
      await g.einzahlen(kr, 3, 10_000_00, heute);
      await g.verteilung(2026, { 1: 0, 2: 3, 3: 1 });
      await g.buche("2026-06-30", k.aufwand, k.bank, 60_000_00);
      const entnahme = await g.buche("2026-07-01", k.entnahme, k.bank, 7_000_00, nachtraeglich ? undefined : 2);
      if (nachtraeglich) for (const partnerNumber of [1, 3, 2]) await g.jahr.assignGbrPartner(g.actor, { entryId: entnahme, partnerNumber });
      await g.jahr.verteilungBuchen(g.actor, 2026, heute);
      const steuern = await g.jahr.gesellschafterSteuern(2026);
      const { daten } = await ebilanzDaten(2026, await g.stammdaten.loadCompany());
      return {
        konten: (await g.jahr.kapitalkonten(2026)).rows.map((r) => r.konten),
        personen: steuern.rows.map((r) => [r.einlagen, r.entnahmen, r.verlust]),
        ebilanz: { bvv: daten.bvv, konten: daten.konten, gesellschafter: daten.gesellschafter },
      };
    };
    const gewaehlt = await verlauf(false);
    expect(gewaehlt.konten[1]?.darlehen).toMatchObject({ einlagen: 30_000_00, entnahmen: -7_000_00, umbuchungen: -30_000_00 });
    expect(gewaehlt.ebilanz.bvv).toMatchObject({ einlagen: 40_000_00, ausschuettungen: 0 });
    expect(await verlauf(true)).toEqual(gewaehlt);
  });
});
