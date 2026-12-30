import type postgres from "postgres";
import { testClient } from "../test-db-client.ts";
import { databaseName, testDatabaseUrl } from "../test-umgebung.ts";
import { datenbankAdresse, datenbankName } from "./ablage.ts";
import { firmenBereitstellen } from "./bereitstellen.ts";
import { type Firma, setzeFirmen, ZENTRALE } from "./kontext.ts";

export const HAUPT: Firma = { nr: 1, kennung: "erste", name: "Erste GmbH", farbe: "#2563EB" };
export const ZWEITE: Firma = { nr: 2, kennung: "zweite", name: "Zweite UG", farbe: "#B45309" };

export interface FirmenTest {
  zentrale: postgres.Sql;
  zweite: postgres.Sql;
  schliessen: () => Promise<void>;
}

/** Datenbanken der weiteren Firmen des Workers, als Kopie der migrierten Vorlage statt mit allen Migrationen */
export async function firmenKlonen(nummern: readonly number[]): Promise<void> {
  const admin = testClient(process.env.TEST_DATABASE_URL!);
  try {
    for (const nr of nummern) {
      const name = datenbankName(testDatabaseUrl!, nr);
      await admin`drop database if exists ${admin(name)} with (force)`;
      await admin`create database ${admin(name)} template ${admin(`${databaseName(process.env.TEST_DATABASE_URL!)}_vorlage`)}`;
    }
  } finally {
    await admin.end();
  }
}

export async function firmenLoeschen(): Promise<void> {
  setzeFirmen(null);
  const admin = testClient(process.env.TEST_DATABASE_URL!);
  try {
    for (const nr of [ZENTRALE.nr, 2, 3]) await admin`drop database if exists ${admin(datenbankName(testDatabaseUrl!, nr))} with (force)`;
  } finally {
    await admin.end();
  }
}

/** Zweite Firma wie nach „Neue Firma“, mit der Datenbank des Workers als erster; `haupt` ist deren Client */
export async function zweiteFirma(haupt: postgres.Sql, umziehen = true): Promise<FirmenTest> {
  await firmenKlonen([ZENTRALE.nr, 2]);
  if (umziehen) {
    await haupt`insert into company (id, name) values (1, ${HAUPT.name}) on conflict (id) do update set name = excluded.name`;
    await haupt`insert into openbuch_firmen (nr, kennung, name, farbe) values (2, ${ZWEITE.kennung}, ${ZWEITE.name}, ${ZWEITE.farbe}) on conflict do nothing`;
    await firmenBereitstellen({ app: testDatabaseUrl!, eigentuemer: undefined }, async () => undefined);
  }
  const zentrale = testClient(datenbankAdresse(testDatabaseUrl!, ZENTRALE.nr));
  const zweite = testClient(datenbankAdresse(testDatabaseUrl!, 2));
  await zentrale`update openbuch_firmen set stand = 'aktiv' where nr = 2`;
  await zentrale`update openbuch_firmen set kennung = ${HAUPT.kennung}, farbe = ${HAUPT.farbe} where nr = 1`;
  setzeFirmen([HAUPT, ZWEITE]);
  return {
    zentrale,
    zweite,
    schliessen: async () => {
      setzeFirmen(null);
      await Promise.all([zentrale.end(), zweite.end()]);
      const { closeDatabase } = await import("../db/index.ts");
      await closeDatabase();
      await firmenLoeschen();
    },
  };
}
