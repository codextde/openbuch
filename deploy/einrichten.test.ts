import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

/*
 * deploy/einrichten.sh und deploy/openbuch.sh mit nachgebautem docker und curl: was in .env landet, was abgelehnt wird und
 * dass ein zweiter Aufruf nichts überschreibt. Mit echten Containern prüft deploy/tests/einrichten.sh den ganzen Weg.
 */
const DATEIEN = ["compose.yml", "compose.openbuch.yml", "compose.lokal.yml", "compose.netz.yml", "openbuch.sh"];

const DOCKER = `#!/bin/sh
printf '%s\\n' "$*" >> "$PROBE/docker.log"
case "$*" in
  "compose version --short") echo "\${PROBE_COMPOSE:-2.40.3}" ;;
  "volume inspect"*) [ -e "$PROBE/volume-da" ] ;;
  *"ps -aq app"*) echo container-app ;;
  *RestartCount*) echo 0 ;;
  *'FROM "user"'*) echo 0 ;;
  *"psql -X -q"*) cat >> "$PROBE/sql.log" ;;
esac
`;
// Vorlagen über file:// mit dem echten curl; auf 127.0.0.1 lauscht nichts, außer PROBE_PORT nennt den Port
const CURL = `#!/bin/sh
for a in "$@"; do ziel=$a; done
case "$ziel" in
  file://*) exec /usr/bin/curl "$@" ;;
  "http://127.0.0.1:\${PROBE_PORT:-keiner}") exit 0 ;;
  http://127.0.0.1:*) exit 7 ;;
  https://github.com/codextde/openbuch/releases/latest) printf 'https://github.com/codextde/openbuch/releases/tag/v1.4.0' ;;
esac
`;

let probe: string;
let ordner: string;
let umgebung: NodeJS.ProcessEnv;

beforeEach(() => {
  probe = mkdtempSync(join(tmpdir(), "openbuch-einrichten-"));
  ordner = join(probe, "openbuch");
  mkdirSync(join(probe, "bin"));
  for (const [name, inhalt] of [
    ["docker", DOCKER],
    ["curl", CURL],
  ] as const) {
    writeFileSync(join(probe, "bin", name), inhalt);
    chmodSync(join(probe, "bin", name), 0o755);
  }
  for (const version of ["1.3.0", "1.4.0"]) {
    mkdirSync(join(probe, "quelle", `v${version}`, "deploy"), { recursive: true });
    for (const datei of DATEIEN) cpSync(join(import.meta.dirname, datei), join(probe, "quelle", `v${version}`, "deploy", datei));
  }
  umgebung = { PATH: `${join(probe, "bin")}:/usr/bin:/bin`, HOME: probe, PROBE: probe, OPENBUCH_QUELLE: `file://${probe}/quelle` };
});
afterEach(() => rmSync(probe, { recursive: true, force: true }));

function lauf(befehl: string[], optionen: { env?: Record<string, string>; input?: string } = {}) {
  const { status, stdout, stderr } = spawnSync(befehl[0]!, befehl.slice(1), {
    env: { ...umgebung, ...optionen.env },
    input: optionen.input ?? "",
    encoding: "utf8",
  });
  return { status, stdout, stderr };
}
const einrichten = (argumente: string[], env?: Record<string, string>) =>
  lauf(["/bin/sh", "-s", "--", "--ohne-fragen", "--ordner", ordner, ...argumente], {
    ...(env && { env }),
    input: readFileSync(join(import.meta.dirname, "einrichten.sh"), "utf8"),
  });
const env = () =>
  Object.fromEntries(
    readFileSync(join(ordner, ".env"), "utf8")
      .split("\n")
      .filter((zeile) => /^[A-Z]/.test(zeile))
      .map((zeile) => [zeile.slice(0, zeile.indexOf("=")), zeile.slice(zeile.indexOf("=") + 1)]),
  );

describe("einrichten.sh", () => {
  test("nur auf diesem Rechner: Schlüssel, neueste Version, Link mit Code, Notfallblatt", () => {
    const { status, stdout, stderr } = einrichten(["--lokal"]);
    expect(stderr).toBe("");
    expect(status).toBe(0);
    const werte = env();
    expect(werte).toMatchObject({
      COMPOSE_PROJECT_NAME: "openbuch",
      COMPOSE_FILE: "compose.yml:compose.openbuch.yml:compose.lokal.yml:compose.override.yml",
      OPENBUCH_VERSION: "1.4.0",
      OPENBUCH_PORT: "3000",
      DOMAIN: "localhost",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: löst Compose auf
      MIGRATION_DATABASE_URL: "postgres://haben:${DB_PASSWORD}@db:5432/haben",
    });
    expect(werte.DB_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    expect(werte.DATABASE_URL).toMatch(/^postgres:\/\/haben_app:[0-9a-f]{48}@db:5432\/haben$/);
    expect(werte.DATABASE_URL).not.toContain(werte.DB_PASSWORD);
    const drei = [werte.ENCRYPTION_KEY!, werte.AUTH_SECRET!, werte.RESTIC_PASSWORD!];
    for (const schluessel of drei) {
      expect(Buffer.from(schluessel, "base64")).toHaveLength(32);
      expect(stdout.split(schluessel)).toHaveLength(2);
    }
    expect(new Set(drei).size).toBe(3);
    expect(stdout).toContain(`http://localhost:3000/setup#code=${werte.HABEN_SETUP_CODE}\n`);
    expect(statSync(join(ordner, ".env")).mode & 0o777).toBe(0o600);
    const sql = readFileSync(join(probe, "sql.log"), "utf8");
    expect(sql).toContain("CREATE ROLE haben_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE");
    // Kein Passwort in der Prozessliste
    expect(readFileSync(join(probe, "docker.log"), "utf8")).not.toMatch(/[0-9a-f]{48}/);
  });

  test("belegter Port 3000: der nächste freie", () => {
    expect(einrichten(["--lokal"], { PROBE_PORT: "3000" }).status).toBe(0);
    expect(env().OPENBUCH_PORT).toBe("3001");
  });

  test.each([
    [["--domain", "https://Buch.Firma.de/"], "domain", "buch.firma.de", "compose.yml:compose.openbuch.yml:compose.override.yml"],
    [["--netz", "buero.fritz.box"], "netz", "buero.fritz.box", "compose.yml:compose.openbuch.yml:compose.netz.yml:compose.override.yml"],
  ])("%j", (argumente, art, name, dateien) => {
    const { status, stdout } = einrichten(argumente);
    expect(status).toBe(0);
    expect(env()).toMatchObject({ OPENBUCH_ART: art, DOMAIN: name, COMPOSE_FILE: dateien });
    expect(stdout).toContain(`https://${name}/setup#code=`);
  });

  test.each([
    [["--domain", "192.168.1.20"], /IP-Adresse/],
    [["--domain", "buch.firma.de:8443"], /IP-Adresse oder hat einen Port/],
    [["--domain", "server"], /Kein gültiger Name/],
    [["--domain", "a b;rm -rf.de"], /Kein gültiger Name/],
    [[], /--domain NAME, --netz oder --lokal/],
  ])("%j wird abgelehnt, ohne etwas anzulegen", (argumente, meldung) => {
    const { status, stderr } = einrichten(argumente);
    expect(status).toBe(1);
    expect(stderr).toMatch(meldung);
    expect(existsSync(join(ordner, ".env"))).toBe(false);
  });

  test("belegte Ports 80 und 443: Hinweis auf den eigenen Reverse Proxy", () => {
    const { status, stderr } = einrichten(["--domain", "buch.firma.de"], { PROBE_PORT: "443" });
    expect(status).toBe(1);
    expect(stderr).toMatch(/Port 443 .*eigener-reverse-proxy/);
  });

  test("ein zweiter Aufruf lässt .env und compose.override.yml, wie sie sind", () => {
    einrichten(["--lokal", "--version", "1.3.0"]);
    writeFileSync(join(ordner, "compose.override.yml"), "services: { app: { mem_limit: 1g } }\n");
    const vorher = readFileSync(join(ordner, ".env"), "utf8");
    const { status, stdout } = einrichten(["--domain", "anders.de"]);
    expect(status).toBe(0);
    expect(stdout).toContain("OpenBuch 1.3.0 schon eingerichtet");
    expect(readFileSync(join(ordner, ".env"), "utf8")).toBe(vorher);
    expect(readFileSync(join(ordner, "compose.override.yml"), "utf8")).toContain("mem_limit");
  });

  test("Datenbank ohne ihre .env: keine neuen Schlüssel", () => {
    writeFileSync(join(probe, "volume-da"), "");
    const { status, stderr } = einrichten(["--lokal"]);
    expect(status).toBe(1);
    expect(stderr).toContain("Es gibt schon eine Datenbank von OpenBuch");
    expect(existsSync(join(ordner, ".env"))).toBe(false);
  });

  test("fremde .env und altes Compose werden abgelehnt", () => {
    expect(einrichten(["--lokal"], { PROBE_COMPOSE: "2.23.0" }).stderr).toMatch(/2\.23\.0 ist zu alt/);
    expect(einrichten(["--lokal"], { PROBE_COMPOSE: "v5.1.0" }).status).toBe(0);
    writeFileSync(join(ordner, ".env"), "DOMAIN=haben.example.de\n");
    expect(einrichten(["--lokal"]).stderr).toContain("nicht von diesem Befehl");
  });
});

describe("openbuch.sh", () => {
  const openbuch = (...argumente: string[]) => lauf([join(ordner, "openbuch.sh"), ...argumente]);
  const versionSetzen = (version: string) =>
    writeFileSync(join(ordner, ".env"), readFileSync(join(ordner, ".env"), "utf8").replace(/^OPENBUCH_VERSION=.*$/m, `OPENBUCH_VERSION=${version}`));

  beforeEach(() => {
    expect(einrichten(["--lokal", "--version", "1.3.0"]).status).toBe(0);
  });

  test.each([
    ["1.3.0", "1.2.9"],
    ["1.10.0", "1.9.9"],
    ["2.0.0", "1.11.4"],
    ["1.4.0", "1.4.0-rc.2"],
    ["1.4.0-rc.10", "1.4.0-rc.9"],
  ])("von %s zurück auf %s geht nur mit dem Backup", (jetzt, ziel) => {
    versionSetzen(jetzt);
    const { status, stderr } = openbuch("update", ziel);
    expect(status).toBe(1);
    expect(stderr).toContain(`${ziel} ist älter als ${jetzt}`);
  });

  test("ohne Nummer nimmt update das neueste Release, eine unbekannte Version ändert nichts", () => {
    versionSetzen("1.4.0");
    expect(openbuch("update").stdout).toContain("OpenBuch 1.4.0 ist schon die gewünschte Version");
    const { status, stderr } = openbuch("update", "1.5.0");
    expect(status).toBe(1);
    expect(stderr).toContain("der Version 1.5.0 lässt sich nicht laden");
    expect(env().OPENBUCH_VERSION).toBe("1.4.0");
  });

  test("ohne Backup kein Update", () => {
    const { status, stderr } = openbuch("update", "1.4.0");
    expect(status).toBe(1);
    expect(stderr).toContain("Das Backup ist fehlgeschlagen, deshalb kein Update");
    expect(env().OPENBUCH_VERSION).toBe("1.3.0");
    expect(existsSync(join(ordner, ".vorher"))).toBe(false);
  });

  test("die Sperre eines beendeten Laufs hält niemanden auf, die eines laufenden schon", () => {
    mkdirSync(join(ordner, ".sperre"));
    writeFileSync(join(ordner, ".sperre", "pid"), String(process.pid));
    expect(openbuch("start").stderr).toContain("läuft schon ein Befehl");
    writeFileSync(join(ordner, ".sperre", "pid"), String(spawnSync("true").pid));
    expect(openbuch("start").status).toBe(0);
    expect(existsSync(join(ordner, ".sperre"))).toBe(false);
  });
});

describe("Vorlagen", () => {
  type Compose = { services: Record<string, { image?: string }> };
  const lesen = (datei: string) => Bun.YAML.parse(readFileSync(join(import.meta.dirname, datei), "utf8")) as Compose;

  test("openbuch.sh nennt die Vorlagen, die zu einer Installation gehören", () => {
    expect(readFileSync(join(import.meta.dirname, "openbuch.sh"), "utf8")).toContain(`VORLAGEN="${DATEIEN.filter((d) => d !== "openbuch.sh").join(" ")}"\n`);
  });

  // Fehlte ein Dienst, liefe er nach einem Update mit latest weiter statt mit der festen Version
  test("compose.openbuch.yml legt jedes unserer Images aus compose.yml fest", () => {
    const eigene = Object.entries(lesen("compose.yml").services).flatMap(([dienst, { image }]) => (image?.includes("codextde") ? [dienst] : []));
    const fest = lesen("compose.openbuch.yml").services;
    expect(Object.keys(fest).sort()).toEqual(eigene.sort());
    for (const { image } of Object.values(fest)) expect(image).toContain(":${OPENBUCH_VERSION");
  });
});
