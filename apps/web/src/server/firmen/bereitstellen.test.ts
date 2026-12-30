import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { testClient } from "../test-db-client.ts";
import { firmenAdressen } from "./adressen.ts";
import { datenbankAdresse } from "./ablage.ts";
import { firmenBereitstellen } from "./bereitstellen.ts";
import { firmenKlonen, firmenLoeschen } from "./test-firmen.ts";

describe.skipIf(!testDatabaseUrl)("Datenbanken weiterer Firmen (Postgres)", () => {
  // let: der Client entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  const adressen = { app: testDatabaseUrl!, eigentuemer: undefined };
  // Die Datenbanken sind Kopien der migrierten Vorlage; die Migrationen selbst prüfen migrate*.test.ts
  const migrieren = async () => undefined;

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await firmenLoeschen();
    await haupt`insert into "user" (id, name, email, role, two_factor_enabled) values ('ina', 'Ina', 'ina@example.com', 'inhaber', true)`;
    await haupt`insert into account (id, account_id, provider_id, user_id, password) values ('k1', 'ina', 'credential', 'ina', 'geheim')`;
    await haupt`insert into two_factor (id, user_id, ciphertext, backup_codes_ciphertext) values ('f1', 'ina', 'c', 'b')`;
    await haupt`insert into session (id, token, user_id, expires_at) values ('s1', 't1', 'ina', now() + interval '1 day')`;
    await haupt`insert into company (id, name) values (1, 'Müller Bau GmbH') on conflict (id) do update set name = excluded.name`;
  });
  afterAll(async () => {
    await haupt.end();
    await firmenLoeschen();
  });

  it("lässt eine Installation mit einer Firma, wie sie ist", async () => {
    expect(await firmenBereitstellen(adressen, migrieren)).toEqual([]);
    expect(await firmenAdressen(testDatabaseUrl!)).toEqual([testDatabaseUrl]);
    expect(await haupt`select id from session`).toHaveLength(1);
  });

  it("legt eine bestellte Firma an und zieht die Zugänge einmal in die Zentrale um", async () => {
    await firmenKlonen([0, 2]);
    await haupt`insert into openbuch_firmen (nr, kennung, name, angelegt_von) values (2, 'holding', 'Holding GmbH', 'ina')`;
    expect(await firmenBereitstellen(adressen, migrieren)).toEqual(["Holding GmbH"]);
    // Ein zweiter Lauf, etwa beim nächsten Start, ändert nichts
    expect(await firmenBereitstellen(adressen, migrieren)).toEqual(["Holding GmbH"]);

    expect(await firmenAdressen(testDatabaseUrl!)).toHaveLength(3);
    const zentrale = testClient(datenbankAdresse(testDatabaseUrl!, 0));
    const zweite = testClient(datenbankAdresse(testDatabaseUrl!, 2));
    try {
      expect(await zentrale`select nr, kennung, stand from openbuch_firmen order by nr`).toEqual([
        { nr: 1, kennung: "mueller-bau", stand: "aktiv" },
        { nr: 2, kennung: "holding", stand: "bereit" },
      ]);
      expect(await zentrale`select user_id, firma from openbuch_firmen_zugaenge`).toEqual([{ user_id: "ina", firma: 1 }]);
      expect(await zentrale`select password from account`).toEqual([{ password: "geheim" }]);
      expect(await zentrale`select token from session`).toEqual([{ token: "t1" }]);
      expect(await zentrale`select two_factor_enabled as an from "user"`).toEqual([{ an: true }]);
      // In der ersten Firma bleibt die Person, ihre Anmeldedaten nicht
      expect(await haupt`select id, role, two_factor_enabled as an from "user"`).toEqual([{ id: "ina", role: "inhaber", an: false }]);
      for (const tabelle of ["account", "session", "two_factor", "openbuch_firmen"]) expect(await haupt`select 1 from ${haupt(tabelle)}`).toHaveLength(0);
      // Die neue Firma beginnt leer
      expect(await zweite`select 1 from "user"`).toHaveLength(0);
      expect(await zweite`select 1 from openbuch_firmen`).toHaveLength(0);
    } finally {
      await Promise.all([zentrale.end(), zweite.end()]);
    }
  });

  it("hält den Start wegen einer neuen Firma nicht an, wegen einer bestehenden schon", async () => {
    const zentrale = testClient(datenbankAdresse(testDatabaseUrl!, 0));
    const scheitert = (nr: number) => (ziel: { app: string }) =>
      ziel.app.endsWith(`_firma_${nr}`) ? Promise.reject(new Error("Platte voll")) : Promise.resolve();
    try {
      await zentrale`insert into openbuch_firmen (nr, kennung, name) values (3, 'neu', 'Neu UG')`;
      expect(await firmenBereitstellen(adressen, scheitert(3))).toEqual(["Holding GmbH"]);
      expect(await zentrale`select stand, fehler from openbuch_firmen where nr = 3`).toEqual([{ stand: "bestellt", fehler: "Platte voll" }]);
      const [da] = await zentrale`select datcollate = (select datcollate from pg_database where datname = current_database()) as gleich
        from pg_database where datname like ${"%_firma_3"} and datname like ${`${new URL(testDatabaseUrl!).pathname.slice(1)}%`}`;
      expect(da).toEqual({ gleich: true });
      await expect(firmenBereitstellen(adressen, scheitert(2))).rejects.toThrow("Die Datenbank der Firma „Holding GmbH“ ließ sich nicht aktualisieren.");
    } finally {
      await zentrale.end();
    }
  });
});
