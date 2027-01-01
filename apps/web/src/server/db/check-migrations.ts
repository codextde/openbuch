import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { kette } from "../../../../../scripts/migrationen/kette.ts";
import { BESTAND, DRIZZLE, JOURNAL, snapshot } from "../../../../../scripts/migrationen/regel.ts";
import { migrationswege } from "./migrationswege.ts";

const EIGENE = resolve("apps/web/drizzle-openbuch");

const schlicht = (sql: string) =>
  sql
    .replace(/--.*$/gm, "")
    .replace(/"(\w+)"/g, "$1")
    .replace(/\bpublic\./g, "")
    .replace(/\s+/g, " ")
    .trim();

function eigeneBefehle(): string[] {
  return (JSON.parse(readFileSync(join(EIGENE, "liste.json"), "utf8")) as string[]).flatMap((name) =>
    schlicht(readFileSync(join(EIGENE, `${name}.sql`), "utf8"))
      .split(";")
      .map((befehl) => befehl.trim()),
  );
}

/** Typ, Vorgabe und NOT NULL einer Spalte, gleich in welcher Reihenfolge; Prüfungen vergleicht ihre eigene Anweisung */
const spalte = (rest: string) =>
  rest
    .replace(/ (?:CHECK|REFERENCES)\b.*$/, "")
    .trim()
    .split(" ")
    .sort()
    .join(" ");
const regel = (tabelle: string, rest: string) => rest.replaceAll(`${tabelle}.`, "").replace(/\s/g, "").toLowerCase();

/** Was das Schema über den Snapshot von Haben hinaus hat, muss die letzte Migration dazu in drizzle-openbuch/ genauso anlegen */
function legtOpenbuchAn(befehl: string, eigene: readonly string[], alle: readonly string[]): boolean {
  const probe = schlicht(befehl).replace(/;$/, "");
  const [, typ, wert] = /^ALTER TYPE (\w+) ADD VALUE '(\w+)'/.exec(probe) ?? [];
  if (typ) return eigene.some((e) => e.startsWith(`ALTER TYPE ${typ} ADD VALUE`) && e.includes(`'${wert}'`));
  const [, tabelle, aktion, name, rest = ""] = /^ALTER TABLE (\w+) (ADD COLUMN|ADD CONSTRAINT|DROP CONSTRAINT) (\w+)(.*)$/.exec(probe) ?? [];
  if (!tabelle) return false;
  // Drizzle ersetzt eine geänderte Prüfung durch DROP und ADD; ein DROP allein hat keine Migration
  if (aktion === "DROP CONSTRAINT") return alle.some((b) => schlicht(b).startsWith(`ALTER TABLE ${tabelle} ADD CONSTRAINT ${name} `));
  const ziel = new RegExp(`^ALTER TABLE ${tabelle} ${aktion}(?: IF NOT EXISTS)? ${name}\\b(.*)$`);
  const treffer = eigene.flatMap((e) => ziel.exec(e)?.[1] ?? []).at(-1);
  if (treffer === undefined) return false;
  return aktion === "ADD COLUMN" ? spalte(rest) === spalte(treffer) : regel(tabelle, rest) === regel(tabelle, treffer);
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
  const eigene = eigeneBefehle();
  const befehle = readdirSync(ziel)
    .filter((name) => name.endsWith(".sql"))
    .flatMap((name) => readFileSync(join(ziel, name), "utf8").split("--> statement-breakpoint"));
  const fremd = befehle.filter((befehl) => !legtOpenbuchAn(befehl, eigene, befehle));
  // Mit einem Snapshot, den es nicht lesen kann, endet drizzle-kit ohne Fehler und ohne Anweisungen
  const ohneErgebnis = befehle.length === 0 && !lauf.stdout.includes("No schema changes");
  if (lauf.status !== 0 || lauf.stderr || ohneErgebnis || fremd.length > 0)
    throw new Error(
      `apps/web/src/server/db/schema.ts: Schema und letzter Snapshot stimmen nicht überein. Bitte db:generate prüfen.\n${lauf.stderr || fremd.join("\n") || lauf.stdout.slice(-400)}`,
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
