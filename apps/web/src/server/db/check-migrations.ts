import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { kette } from "../../../../../scripts/migrationen/kette.ts";
import { BESTAND, DRIZZLE, JOURNAL, snapshot } from "../../../../../scripts/migrationen/regel.ts";
import { migrationswege } from "./migrationswege.ts";

/** Neuer Wert eines Aufzählungstyps von Haben, den eine Migration in drizzle-openbuch/ anlegt */
function eigenerAufzaehlungswert(befehl: string): boolean {
  const [, typ, wert] = /^\s*ALTER TYPE "public"\."(\w+)" ADD VALUE '(\w+)'[^;]*;\s*$/.exec(befehl) ?? [];
  const ordner = resolve("apps/web/drizzle-openbuch");
  return (
    wert !== undefined &&
    readdirSync(ordner).some(
      (name) => name.endsWith(".sql") && readFileSync(join(ordner, name), "utf8").includes(`ALTER TYPE ${typ} ADD VALUE IF NOT EXISTS '${wert}'`),
    )
  );
}

// Auch eine reine Schemaänderung ohne passende Migration muss auffallen. Drizzle darf nur in der Kopie schreiben.
function schema(ordner: string, letzter: string) {
  const ziel = join(ordner, "schema");
  mkdirSync(join(ziel, "meta"), { recursive: true });
  copyFileSync(JOURNAL, join(ziel, "meta/_journal.json"));
  const datei = snapshot(letzter);
  copyFileSync(datei, join(ziel, "meta", basename(datei)));
  const cwd = resolve("apps/web");
  const lauf = spawnSync(
    process.execPath,
    ["--bun", "drizzle-kit", "generate", "--dialect=postgresql", "--schema=./src/server/db/schema.ts", `--out=${relative(cwd, ziel)}`, "--name=probe"],
    { cwd, encoding: "utf8" },
  );
  if (lauf.error) throw lauf.error;
  // Spalten openbuch_… an Tabellen aus Haben legt drizzle-openbuch/ an, sie fehlen im Snapshot mit Absicht
  const probe = readdirSync(ziel)
    .filter((name) => name.endsWith(".sql"))
    .flatMap((name) => readFileSync(join(ziel, name), "utf8").split("--> statement-breakpoint"));
  const nurEigene =
    probe.length > 0 && probe.every((befehl) => /^\s*ALTER TABLE "\w+" ADD COLUMN "openbuch_\w+" [^;]*;\s*$/.test(befehl) || eigenerAufzaehlungswert(befehl));
  if (lauf.status !== 0 || lauf.stderr || !(nurEigene || lauf.stdout.includes("No schema changes")))
    throw new Error(
      `apps/web/src/server/db/schema.ts: Schema und letzter Snapshot stimmen nicht überein. Bitte db:generate prüfen.\n${lauf.stderr || lauf.stdout.slice(-400)}`,
    );
}

async function pruefen() {
  const ziel = process.argv[2];
  if (!ziel) throw new Error("Aufruf: bun run db:check-migrations <Zielbranch oder Commit>");
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL für die Migrationsprüfung fehlt");
  const { basis, alt, vorher, eintraege, neu } = kette(ziel);
  console.info(`${eintraege.length} Migrationen, davon ${neu.length} neu gegenüber ${basis}`);
  const ordner = mkdtempSync(join(tmpdir(), "haben-migrationswege-"));
  try {
    schema(ordner, eintraege.at(-1)!.tag);
    // Die SQL-Dateien sind bereits bytegenau gegen den Zielbranch geprüft. Der Stand vor dem Update braucht auch den letzten Snapshot des Zielbranches.
    const start = join(ordner, "basis");
    mkdirSync(join(start, "meta"), { recursive: true });
    writeFileSync(join(start, "meta/_journal.json"), vorher);
    const letzter = snapshot(alt.at(-1)!.tag);
    copyFileSync(letzter, join(start, "meta", basename(letzter)));
    for (const { tag } of alt) copyFileSync(join(DRIZZLE, `${tag}.sql`), join(start, `${tag}.sql`));
    const bestand = JSON.parse(execFileSync("git", ["show", `${basis}:${BESTAND}`], { encoding: "utf8" }));
    await migrationswege(start, DRIZZLE, bestand);
    console.info("Neuinstallation und Update stimmen überein. Siegel, Audit-Kette und Sollbestand geprüft.");
  } finally {
    rmSync(ordner, { force: true, recursive: true });
  }
}

await pruefen();
