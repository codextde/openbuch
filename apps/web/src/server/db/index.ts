import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env.ts";
import { datenbankAdresse } from "../firmen/ablage.ts";
import { jeDatenbank } from "../firmen/datenbank.ts";
import { HAUPTFIRMA, inFirma } from "../firmen/kontext.ts";
import { keepAcrossReloads } from "../hot-reload.ts";
import { readDatabaseAccess } from "./roles.ts";
import * as schema from "./schema.ts";

/**
 * Prozessweit statt je Modul: im Build bringen Nitro-Plugins und SSR-Bundle je eine eigene Kopie dieser Datei mit,
 * jede mit eigenem Pool. closeDatabase() muss alle schließen.
 */
const CLIENTS = Symbol.for("haben.dbClients");
const registry = globalThis as { [CLIENTS]?: Set<postgres.Sql> };

const clients = registry[CLIENTS] ?? new Set();
registry[CLIENTS] = clients;

/** Frist von closeDatabase(), zugleich die Grenze für den Aufbau einer Verbindung */
const CLOSE_TIMEOUT_SECONDS = 5;

/** DATABASE_URL des Betreibers, auch bevor eine Firma gewählt ist */
const hauptAdresse = () => inFirma(HAUPTFIRMA, env).DATABASE_URL;

// Im Dev-Server derselbe Pool über das Neuladen hinweg (#2291)
const client = keepAcrossReloads(import.meta.hot, "pool", () =>
  postgres(hauptAdresse(), {
    max: 10,
    // Gilt je Versuch für Verbindung und Anmeldung (postgres.js 4.1.1 src/startup.js, attempt), voreingestellt 30 s.
    // Nicht länger als die Frist von closeDatabase(): Ein Socket, dessen TCP-Verbindung noch nicht steht, ist end()
    // unbekannt (src/startup.js session, src/pool.js destroy), und erst diese Grenze beendet den Versuch. Bis dahin lebt
    // der Prozess nach SIGTERM weiter, podman stop und docker stop schicken nach zehn Sekunden SIGKILL (#3438).
    // Zugleich das Fenster, in dem der Pool nach CONNECTION_CLOSED oder 53300 (zu viele Verbindungen) neu versucht, bevor
    // er wartende Abfragen ablehnt (src/pool.js, attempted). Die Option gilt vor ?connect_timeout= in DATABASE_URL und
    // vor PGCONNECT_TIMEOUT (src/index.js, parseOptions).
    connect_timeout: CLOSE_TIMEOUT_SECONDS,
  }),
);
clients.add(client);

const WEITERE = Symbol.for("openbuch.dbWeitere");
const weitere = globalThis as { [WEITERE]?: Map<number, postgres.Sql> };

/**
 * Weitere Firmen (server/firmen/) und die Zentrale haben je eine eigene Datenbank auf demselben Server. Dort zählen alle Verbindungen
 * zusammen, deshalb hat jede nur einen kleinen Pool, den sich die beiden Kopien dieser Datei teilen, und gibt ihn nach kurzer Ruhe frei
 * (docs/mehrere-firmen.md, „Verbindungen“).
 */
const VERBINDUNGEN_JE_FIRMA = 5;

function firmenPool(nr: number): postgres.Sql {
  weitere[WEITERE] ??= new Map();
  const vorhanden = weitere[WEITERE].get(nr);
  if (vorhanden) return vorhanden;
  const pool = postgres(datenbankAdresse(hauptAdresse(), nr), {
    max: VERBINDUNGEN_JE_FIRMA,
    idle_timeout: 20,
    connect_timeout: CLOSE_TIMEOUT_SECONDS,
  });
  weitere[WEITERE].set(nr, pool);
  clients.add(pool);
  return pool;
}

export const db = jeDatenbank(drizzle(client, { schema }), (nr) => drizzle(firmenPool(nr), { schema }));

/** Verbindung zur Datenbank aus DATABASE_URL, für Prüfungen des Betreibers unabhängig von einer Firma */
export const hauptClient = client;

export const databaseAccessInfo = () => readDatabaseAccess(client);
export type { DatabaseAccessInfo } from "./roles.ts";

/**
 * Schließt die Verbindungen zu PostgreSQL, damit der Prozess sich beenden kann. Laufende Abfragen dürfen noch
 * `CLOSE_TIMEOUT_SECONDS` lang fertig werden. Ein Versuch, der beim Aufruf schon eine Verbindung aufbaut, endet
 * spätestens mit dieser Frist; eine kürzere ließe ihn über das Ende hinaus leben.
 */
export async function closeDatabase(): Promise<void> {
  const open = [...clients];
  clients.clear();
  weitere[WEITERE]?.clear();
  await Promise.all(open.map((c) => c.end({ timeout: CLOSE_TIMEOUT_SECONDS })));
}

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export { schema };
