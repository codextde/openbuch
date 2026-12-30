import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { recordAppVersion } from "./app-version.ts";
import { MIGRATION_LOCK } from "./app-lock.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { readHealth } from "./health.ts";
import { checkApplicationConnection, grantApplicationAccess, readDatabaseAccess } from "./roles.ts";
import { routeConsoleThroughLogger } from "../log.ts";
import { MIGRATIONS_DATEI_VARIABLEN, secretsAusDateien } from "../secret-dateien.ts";
import { firmenDatenbanken } from "../firmen/adressen.ts";
import { firmenBereitstellen } from "../firmen/bereitstellen.ts";

// Läuft im Container vor dem Server (deploy/entrypoint.sh): Stufe, Format und Filter wie im Server
routeConsoleThroughLogger({ component: "migration" });

secretsAusDateien({ namen: MIGRATIONS_DATEI_VARIABLEN });
const applicationUrl = process.env.DATABASE_URL;
if (!applicationUrl) throw new Error("DATABASE_URL fehlt (oder DATABASE_URL_FILE)");

// Hinweise von PostgreSQL als Meldung mit Feldern; postgres.js schriebe sonst das ganze Objekt samt Quelldatei des Servers
const onnotice = ({ message, severity, code }: postgres.Notice) => console[severity === "WARNING" ? "warn" : "info"](message, { severity, code });

// Zwei gleichzeitig startende Container migrieren nacheinander statt gegeneinander.
async function anwenden(appUrl: string, eigentuemer = process.env.MIGRATION_DATABASE_URL) {
  const migrationUrl = eigentuemer || appUrl;
  // Eine Verbindung: die Sperre gilt für die Sitzung, in der auch migriert wird.
  const client = postgres(migrationUrl, { max: 1, onnotice });
  const application = eigentuemer ? postgres(appUrl, { max: 1, onnotice }) : null;
  try {
    await client`select pg_advisory_lock(${MIGRATION_LOCK})`;
    const app = application ? await checkApplicationConnection(client, application, MIGRATION_LOCK) : null;
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../../../drizzle", import.meta.url)),
    });
    await openbuchMigrieren(client, fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url)));
    if (app) await grantApplicationAccess(client, app);
    await recordAppVersion(client);
    await client`select pg_advisory_unlock(${MIGRATION_LOCK})`;
  } finally {
    await Promise.all([client.end(), application?.end()]);
  }
  console.log("Migrationen angewendet");
}

/**
 * HABEN_MIGRATION=extern: Ein eigener Dienst hat vorher migriert (haben-entrypoint migrate). Ohne Eigentümerverbindung
 * prüft die App beim Start, was sonst die Migration prüft: eine eingeschränkte eigene Anmeldung und den Stand des
 * Schemas. Nach einem Neustart des Hosts startet nur die App, nicht der Dienst migrate.
 */
async function externPruefen(appUrl: string) {
  if (process.env.MIGRATION_DATABASE_URL) throw new Error("Mit HABEN_MIGRATION=extern gehört MIGRATION_DATABASE_URL nur in den Dienst migrate.");
  const application = postgres(appUrl, { max: 1, onnotice });
  try {
    const access = await readDatabaseAccess(application);
    if (!access.restricted) throw new Error(`Die App-Anmeldung ist nicht eingeschränkt: ${access.problems.join(" ")}`);
    const stand = await readHealth(application, AbortSignal.timeout(10_000));
    if (stand === "migrations")
      throw new Error("Die Datenbank ist nicht auf dem Stand dieses Images: Erst muss der Dienst migrate mit demselben Image laufen.");
    if (stand !== "pass") throw new Error("Die Datenbank ist nicht erreichbar.");
  } finally {
    await application.end();
  }
  console.log("Migration extern: App-Anmeldung und Stand der Datenbank geprüft");
}

const ANTWORT_MS = 20_000;

/** Neben der laufenden App (modules/firmen/anlegen.ts): Sie hält Änderungen an oder wechselt in die Zentrale und antwortet */
async function anApp(auftrag: "anhalten" | "zentrale") {
  if (!process.send) return;
  const antwort = once(process, "message", { signal: AbortSignal.timeout(ANTWORT_MS) });
  process.send(auftrag);
  await antwort;
}

/** Weitere Firmen (server/firmen/): mit HABEN_MIGRATION=firmen nur sie, neben der laufenden App gestartet nach „Neue Firma“ */
async function weitereFirmen(appUrl: string) {
  const adressen = { app: appUrl, eigentuemer: process.env.MIGRATION_DATABASE_URL || undefined };
  const namen = await firmenBereitstellen(adressen, ({ app, eigentuemer }) => anwenden(app, eigentuemer), {
    anhalten: () => anApp("anhalten"),
    umschalten: () => anApp("zentrale"),
  });
  if (namen.length > 0) console.log(`Weitere Firmen auf dem Stand: ${namen.length}`);
}

const modus = process.env.HABEN_MIGRATION;
if (modus && modus !== "extern" && modus !== "firmen")
  throw new Error(`HABEN_MIGRATION hat einen unbekannten Wert (${modus}); erlaubt ist nur „extern“ oder leer.`);
if (modus === "extern") {
  for (const { adresse, archiviert } of await firmenDatenbanken(applicationUrl))
    await externPruefen(adresse).catch((error: unknown) => {
      if (!archiviert) throw error;
      console.error("Archivierte Firma:", error);
    });
} else {
  if (modus !== "firmen") await anwenden(applicationUrl);
  await weitereFirmen(applicationUrl);
}
// Die Leitung zur App hielte den Prozess sonst offen
process.disconnect?.();
