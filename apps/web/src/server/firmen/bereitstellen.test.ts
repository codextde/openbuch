import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { testClient } from "../test-db-client.ts";
import { firmenAdressen } from "./adressen.ts";
import { datenbankAdresse, datenbankName, zentraleName } from "./ablage.ts";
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
    await haupt`insert into openbuch_sicherheit (id, passwort_online) values (1, true) on conflict (id) do update set passwort_online = true`;
    await haupt`insert into password_reset_links (token_hash, user_id, created_by, expires_at, redeemed_at) values ('h', 'tom', 'ina', now(), now())`;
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

  it("scheitert schon die erste Bestellung, startet die bestehende Firma, und der Grund steht am Auftrag", async () => {
    await haupt`insert into openbuch_firmen (nr, kennung, name, angelegt_von) values (2, 'holding', 'Holding GmbH', 'ina')`;
    for (const [code, grund] of [
      ["42501", "Recht, Datenbanken anzulegen"],
      ["53100", "keinen Platz"],
    ] as const) {
      const scheitert = () => Promise.reject(Object.assign(new Error("create database"), { code }));
      expect(await firmenBereitstellen(adressen, scheitert)).toEqual([]);
      expect(await haupt`select stand, fehler from openbuch_firmen`).toEqual([{ stand: "bestellt", fehler: expect.stringContaining(grund) }]);
    }
    // Zugänge sind noch, wo sie waren, und die halb angelegte Zentrale gilt nicht
    expect(await haupt`select 1 from account`).toHaveLength(1);
    expect(await firmenAdressen(testDatabaseUrl!).catch(() => "unlesbar")).toBe("unlesbar");
    await haupt`delete from openbuch_firmen`;
    // Ohne Auftrag fragt auch niemand mehr danach
    expect(await firmenBereitstellen(adressen, () => Promise.reject(new Error("nie")))).toEqual([]);
    expect(zentraleName(`postgres://db/${"x".repeat(60)}`)).toBeNull();
  });

  it("legt eine bestellte Firma an und zieht die Zugänge einmal in die Zentrale um", async () => {
    await firmenKlonen([0, 2]);
    await haupt`insert into openbuch_firmen (nr, kennung, name, angelegt_von) values (2, 'holding', 'Holding GmbH', 'ina')`;
    // Die laufende App hält erst an, was an Zugängen ändert: Bis dahin geht es noch durch, danach steht es in der Zentrale
    const schritte: string[] = [];
    const app = {
      anhalten: async () => {
        await haupt`update account set password = 'gerade noch' where id = 'k1'`;
        schritte.push("anhalten");
      },
      umschalten: async () => void schritte.push("umschalten"),
    };
    expect(await firmenBereitstellen(adressen, migrieren, app)).toEqual(["Holding GmbH"]);
    expect(schritte).toEqual(["anhalten", "umschalten"]);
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
      expect(await zentrale`select password from account`).toEqual([{ password: "gerade noch" }]);
      expect(await zentrale`select token from session`).toEqual([{ token: "t1" }]);
      expect(await zentrale`select two_factor_enabled as an from "user"`).toEqual([{ an: true }]);
      // Auch die Prüfung neuer Passwörter im Netz gilt weiter, und wer einmal einen Link eingelöst hat, steht dort (eigener-zugang.ts)
      expect(await zentrale`select passwort_online as an from openbuch_sicherheit`).toEqual([{ an: true }]);
      expect(await zentrale`select user_id from password_reset_links where redeemed_at is not null`).toEqual([{ user_id: "tom" }]);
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
      await zentrale`update openbuch_firmen set stand = 'aktiv' where nr = 2`;
      await expect(firmenBereitstellen(adressen, scheitert(2))).rejects.toThrow("Die Firma „Holding GmbH“ startet nicht. Platte voll");
    } finally {
      await zentrale.end();
    }
  });

  it("legt eine verlorene Datenbank nie leer neu an; fehlt die einer archivierten Firma, starten die übrigen", async () => {
    const zentrale = testClient(datenbankAdresse(testDatabaseUrl!, 0));
    const admin = testClient(process.env.TEST_DATABASE_URL!);
    const zweite = datenbankName(testDatabaseUrl!, 2);
    const da = async () => (await admin`select 1 from pg_database where datname = ${zweite}`).length === 1;
    try {
      await admin`drop database ${admin(zweite)} with (force)`;
      await expect(firmenBereitstellen(adressen, migrieren)).rejects.toThrow(`Die Datenbank ${zweite} fehlt. Spiel ein Backup ein`);
      expect(await da()).toBe(false);
      await zentrale`update openbuch_firmen set stand = 'archiviert' where nr = 2`;
      expect(await firmenBereitstellen(adressen, migrieren)).toEqual(["Neu UG"]);
      expect(await zentrale`select stand, fehler from openbuch_firmen order by nr`).toMatchObject([
        { stand: "aktiv", fehler: null },
        { stand: "archiviert", fehler: expect.stringContaining("fehlt") },
        { stand: "bereit", fehler: null },
      ]);
      expect(await da()).toBe(false);
      // Liegt unter dem Namen einer neuen Firma schon eine mit Personen, übernimmt sie niemand
      await firmenKlonen([2]);
      const fremd = testClient(datenbankAdresse(testDatabaseUrl!, 2));
      await fremd`insert into "user" (id, name, email, role) values ('x', 'X', 'x@example.com', 'inhaber')`;
      await fremd.end();
      await zentrale`update openbuch_firmen set stand = 'bestellt', fehler = null where nr = 2`;
      expect(await firmenBereitstellen(adressen, migrieren)).toEqual(["Neu UG"]);
      expect(await zentrale`select fehler from openbuch_firmen where nr = 2`).toEqual([{ fehler: expect.stringContaining("schon eine Datenbank mit Daten") }]);
    } finally {
      await Promise.all([zentrale.end(), admin.end()]);
    }
  });

  it("löscht keine Zugänge, die neuer sind als die der Zentrale, etwa nach einer Weile mit einer älteren Version", async () => {
    const wieder = (wann: string) => haupt`insert into account (id, account_id, provider_id, user_id, password, updated_at)
      values ('k1', 'ina', 'credential', 'ina', 'neuer', now() + ${wann}::interval)`;
    // Ein eingespieltes altes Backup: Die Zentrale ist neuer, hier wird nur aufgeräumt
    await wieder("-1 day");
    await firmenBereitstellen(adressen, migrieren);
    expect(await haupt`select 1 from account`).toHaveLength(0);
    await wieder("1 day");
    await expect(firmenBereitstellen(adressen, migrieren)).rejects.toThrow("neuere Zugänge als in der Zentrale");
    expect(await haupt`select password from account`).toEqual([{ password: "neuer" }]);
  });
});
