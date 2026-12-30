/**
 * Baut docs/ zur Hilfe und legt sie neben die gebaute App (apps/web/.output/hilfe); die App liefert sie unter /hilfe/ aus
 * (apps/web/src/server/hilfe.ts). Läuft am Ende von `bun run build`. Hat sich nichts geändert, kommt das Ergebnis des letzten
 * Laufs aus website/hilfe/.
 *
 * Aufruf: bun website/openbuch/bauen.ts
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { packen } from "./packen.ts";
import { quelleSchreiben } from "./quelle.ts";

const WURZEL = resolve(import.meta.dirname, "../..");
const im = (pfad: string) => join(WURZEL, pfad);
const PAKET = im("website/hilfe");
const STAND = join(PAKET, "stand.txt");

/** Alles, wovon die Hilfe abhängt */
const EINGABEN = [
  "docs",
  "website/openbuch",
  "website/src",
  "website/package.json",
  "website/bun.lock",
  "apps/web/openbuch/marke.ts",
  "apps/web/public/favicon.svg",
];
const NEBENBEI = /(?:^|\/)(?:\.astro|node_modules|\.DS_Store)(?:\/|$)/;

function dateien(pfad: string): string[] {
  const eintraege = readdirSync(pfad, { recursive: true, withFileTypes: true });
  return eintraege.filter((eintrag) => eintrag.isFile()).map((eintrag) => join(eintrag.parentPath, eintrag.name));
}

function pruefsumme(): string {
  const hash = createHash("sha256").update(Bun.version);
  const alle = EINGABEN.map(im).flatMap((pfad) => (pfad.match(/\.\w+$/) ? [pfad] : dateien(pfad)));
  for (const datei of alle
    .map((pfad) => relative(WURZEL, pfad))
    .filter((pfad) => !NEBENBEI.test(pfad))
    .sort())
    hash
      .update(datei)
      .update("\0")
      .update(readFileSync(im(datei)));
  return hash.digest("hex");
}

function ausfuehren(befehl: string[], ordner: string, umgebung: Record<string, string> = {}): void {
  const lauf = Bun.spawnSync([process.execPath, ...befehl], { cwd: im(ordner), env: { ...process.env, ...umgebung }, stdout: "pipe", stderr: "pipe" });
  if (lauf.exitCode === 0) return;
  console.error(`${lauf.stdout}${lauf.stderr}`.slice(-8000));
  throw new Error(`Hilfe: „bun ${befehl.join(" ")}“ ist fehlgeschlagen`);
}

async function bauen(): Promise<void> {
  ausfuehren(["install", "--frozen-lockfile"], "website");
  quelleSchreiben(im("docs"), im("website/quelle"));
  // Ohne Git: Das Datum unter jeder Seite käme sonst aus der Historie dieses Ordners, im Container gibt es keine
  ausfuehren(["--bun", "astro", "build", "--force", "--root", "openbuch"], "website", { ASTRO_TELEMETRY_DISABLED: "1", GIT_DIR: "/kein-git" });
  const gebaut = im("website/dist-hilfe");
  const { check } = (await import("@speicherstadt/docs/check")) as typeof import("@speicherstadt/docs/check");
  // Der Link zurück in die App liegt als einziger außerhalb von /hilfe
  const probleme = (await check(gebaut, { site: "/hilfe", languages: ["de"], dates: false })).filter(
    (problem) => !problem.endsWith(": / (ohne den Unterpfad /hilfe)"),
  );
  // Nur ein Hinweis: An einem toten Link in der Doku soll der Build der App nicht scheitern, dafür gibt es apps/web/openbuch/hilfe.test.ts
  for (const problem of new Set(probleme)) console.warn(`Hilfe: ${problem}`);
  packen({ gebaut, quelle: im("website/quelle"), ziel: PAKET });
}

const beginn = performance.now();
const stand = pruefsumme();
if (existsSync(STAND) && readFileSync(STAND, "utf8") === stand) {
  console.log("Hilfe: unverändert");
} else {
  await bauen();
  writeFileSync(STAND, stand);
  console.log(`Hilfe: gebaut in ${Math.round((performance.now() - beginn) / 1000)} s`);
}

const app = im("apps/web/.output");
if (existsSync(app)) {
  rmSync(join(app, "hilfe"), { recursive: true, force: true });
  cpSync(PAKET, join(app, "hilfe"), { recursive: true });
}
