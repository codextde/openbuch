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

// Der Ordner steht fest im Skript: Aus der Umgebung kommt bei docker compose nur an, was openbuch.sh durchlässt
const docker = (probe: string) => `#!/bin/sh
printf '%s\\n' "$*" >> "${probe}/docker.log"
case "$*" in
  "compose version --short") echo "\${PROBE_COMPOSE:-2.40.3}"; exit ;;
  compose*) env | sed 's/=.*//' >> "${probe}/umgebung.log" ;;
esac
case "$*" in
  "volume inspect"*) [ -e "${probe}/volume-da" ] ;;
  *"ps -aq app"*) echo container-app ;;
  *RestartCount*) echo 0 ;;
  *'FROM "user"'*) echo 0 ;;
  *pg_isready*127.0.0.1*) [ ! -e "${probe}/hilfsserver" ] || { rm "${probe}/hilfsserver"; exit 1; } ;;
  *"datname ~ '^haben_("*) [ ! -e "${probe}/firmen" ] || cat "${probe}/firmen" ;;
  *"psql -X -q"*) [ ! -e "${probe}/hilfsserver" ] && cat >> "${probe}/sql.log" ;;
  *"backup backup.sh") [ ! -e "${probe}/backup-geht" ] || echo "Snapshot 0123abcd: 1 Dateien" ;;
  *haben-vor-update) [ ! -e "${probe}/backup-geht" ] || echo '[{"short_id":"4567abcd"}]' ;;
  *"api/health"*) [ ! -e "${probe}/app-kaputt" ] || exit 1 ;;
  *" restore "*) [ ! -e "${probe}/restore-kaputt" ] ;;
  *'cat "$STORAGE_ENCRYPTION_KEY_FILE"') printf schluessel-aus-datei ;;
esac
`;
// Ein Terminal für das Skript, mit den Antworten als Eingabe. Das leere Lesen am Ende wird zum OSError, den spawn erwartet:
// Bis Python 3.9 wartete es sonst ewig
const TERMINAL = `import os, pty, sys
def lesen(fd):
    daten = os.read(fd, 1024)
    if not daten: raise OSError
    return daten
sys.exit(1 if pty.spawn(sys.argv[1:], lesen) else 0)`;
const ip = (adresse: string) => `#!/bin/sh\necho "1.1.1.1 via 10.0.0.1 dev eth0 src ${adresse} uid 1000"\n`;
// Vorlagen über file:// mit dem echten curl; auf 127.0.0.1 lauscht nichts, außer PROBE_PORT nennt den Port
const CURL = `#!/bin/sh
for a in "$@"; do ziel=$a; [ "$a" = --noproxy ] && direkt=ja; done
case "$ziel" in
  file://*) exec /usr/bin/curl "$@" ;;
  "http://127.0.0.1:\${PROBE_PORT:-keiner}") exit 0 ;;
  http://127.0.0.1:*) [ -n "$direkt" ] && [ "$PROBE_PORT" != alle ] && exit 7 || exit 0 ;;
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
    ["docker", docker(probe)],
    ["curl", CURL],
    ["ip", ip("192.168.1.20")],
  ] as const) {
    writeFileSync(join(probe, "bin", name), inhalt);
    chmodSync(join(probe, "bin", name), 0o755);
  }
  for (const version of ["1.3.0", "1.4.0"]) {
    mkdirSync(join(probe, "quelle", `v${version}`, "deploy"), { recursive: true });
    for (const datei of DATEIEN) cpSync(join(import.meta.dirname, datei), join(probe, "quelle", `v${version}`, "deploy", datei));
  }
  umgebung = { PATH: `${join(probe, "bin")}:/usr/bin:/bin`, HOME: probe, OPENBUCH_QUELLE: `file://${probe}/quelle` };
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
const imTerminal = (befehl: string, eingabe = "") =>
  lauf(["/usr/bin/env", "python3", "-c", TERMINAL, "/bin/sh", "-c", befehl], { input: eingabe }).stdout.replaceAll("\r\n", "\n");
const env = () =>
  Object.fromEntries(
    readFileSync(join(ordner, ".env"), "utf8")
      .split("\n")
      .filter((zeile) => /^[A-Z]/.test(zeile))
      .map((zeile) => [zeile.slice(0, zeile.indexOf("=")), zeile.slice(zeile.indexOf("=") + 1)]),
  );

describe("einrichten.sh", () => {
  test("nur auf diesem Rechner: Schlüssel, neueste Version, ohne Terminal kein Geheimnis in der Ausgabe", () => {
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
      expect(stdout).not.toContain(schluessel);
    }
    expect(new Set(drei).size).toBe(3);
    expect(stdout).not.toContain(werte.HABEN_SETUP_CODE!);
    expect(stdout).toMatch(/openbuch\.sh link\n[\s\S]*openbuch\.sh notfallblatt/);
    expect(lauf([join(ordner, "openbuch.sh"), "link"]).stdout).toContain(`http://localhost:3000/setup#code=${werte.HABEN_SETUP_CODE}\n`);
    expect(statSync(join(ordner, ".env")).mode & 0o777).toBe(0o600);
    const sql = readFileSync(join(probe, "sql.log"), "utf8");
    expect(sql).toContain("CREATE ROLE haben_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE");
    // Kein Passwort in der Prozessliste
    expect(readFileSync(join(probe, "docker.log"), "utf8")).not.toMatch(/[0-9a-f]{48}/);
  });

  test("im Terminal: Antworten auf die Fragen, Notfallblatt und Link mit Code, die Bestätigung bleibt", () => {
    const skript = join(import.meta.dirname, "einrichten.sh");
    const befehl = `cat '${skript}' | sh -s -- --ordner '${ordner}'`;
    const ausgabe = imTerminal(befehl, "lokal\nja\n");
    const werte = env();
    expect(werte).toMatchObject({ OPENBUCH_ART: "lokal", DOMAIN: "localhost" });
    for (const name of ["ENCRYPTION_KEY", "AUTH_SECRET", "RESTIC_PASSWORD"]) expect(ausgabe.split(` ${name}=${werte[name]}\n`)).toHaveLength(2);
    expect(ausgabe).toContain(`http://localhost:3000/setup#code=${werte.HABEN_SETUP_CODE}\n`);
    expect(werte.OPENBUCH_NOTFALLBLATT).toMatch(/^\d{4}-\d\d-\d\d_\d+$/);
    expect(ausgabe).not.toContain("noch nicht bestätigt");
    expect(imTerminal(befehl)).not.toContain(werte.ENCRYPTION_KEY);
  });

  // Beim ersten Start antwortet auf dem Socket erst ein Hilfsserver ohne die Datenbank
  test("wartet auf die fertige Datenbank, bevor es die Rolle anlegt", () => {
    writeFileSync(join(probe, "hilfsserver"), "");
    expect(einrichten(["--lokal"]).status).toBe(0);
    expect(readFileSync(join(probe, "sql.log"), "utf8")).toContain("CREATE ROLE haben_app");
  });

  test("belegter Port 3000: der nächste freie; ist keiner frei, endet die Suche", () => {
    expect(einrichten(["--lokal"], { PROBE_PORT: "alle" }).stderr).toContain("Port 3050 ist belegt");
    expect(einrichten(["--lokal"], { PROBE_PORT: "3000" }).status).toBe(0);
    expect(env().OPENBUCH_PORT).toBe("3001");
  });

  test("nichts aus der Shell kommt bei Compose an, außer der Wahl des Docker-Servers", () => {
    const fremd = Object.fromEntries(
      ["compose.yml", "compose.openbuch.yml", "compose.lokal.yml", "compose.netz.yml"]
        .flatMap((datei) => [...readFileSync(join(import.meta.dirname, datei), "utf8").matchAll(/(?<!\$)\$\{(\w+)/g)].map((treffer) => treffer[1]!))
        .concat("COMPOSE_FILE", "COMPOSE_PROJECT_NAME", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES", "AWS_SESSION_TOKEN")
        .filter((name) => !name.startsWith("OPENBUCH_"))
        .map((name) => [name, "aus-der-shell"]),
    );
    expect(Object.keys(fremd)).toContain("ANTHROPIC_API_KEY");
    expect(einrichten(["--lokal", "--version", "1.3.0"], { ...fremd, DOCKER_HOST: "unix:///docker.sock" }).status).toBe(0);
    writeFileSync(join(probe, "backup-geht"), "");
    for (const befehl of [["update", "1.4.0"], ["zurueck"], ["sichern"], ["wiederherstellen"], ["status"], ["stop"]])
      expect(lauf([join(ordner, "openbuch.sh"), ...befehl], { env: { ...fremd, OPENBUCH_VERSION: "9.9.9" }, input: "ja\n" }).status, befehl[0]).toBe(0);
    const angekommen = new Set(readFileSync(join(probe, "umgebung.log"), "utf8").trim().split("\n"));
    // Die Shell des nachgebauten docker setzt PWD, SHLVL und _ selbst, TERM lässt openbuch.sh mit Absicht durch
    for (const name of ["PATH", "HOME", "TERM", "DOCKER_HOST", "PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"]) angekommen.delete(name);
    expect([...angekommen]).toEqual([]);
  });

  test.each([
    ["8.8.8.8", 1],
    ["172.32.0.1", 1],
    ["100.128.0.1", 1],
    ["172.16.4.2", 0],
    ["100.64.0.9", 0],
    ["10.1.2.3", 0],
  ])("nur im eigenen Netz auf einem Rechner mit %s", (adresse, status) => {
    writeFileSync(join(probe, "bin", "ip"), ip(adresse));
    const ergebnis = einrichten(["--netz", "buero.local"]);
    expect(ergebnis.status).toBe(status);
    if (status) expect(ergebnis.stderr).toContain(`steht mit ${adresse} direkt im Internet`);
    expect(existsSync(join(ordner, ".env"))).toBe(status === 0);
  });

  test.each([
    [["--domain", "https://Buch.Firma.de/"], "domain", "buch.firma.de", "compose.yml:compose.openbuch.yml:compose.override.yml"],
    [["--netz", "buero.fritz.box"], "netz", "buero.fritz.box", "compose.yml:compose.openbuch.yml:compose.netz.yml:compose.override.yml"],
  ])("%j", (argumente, art, name, dateien) => {
    const { status, stdout } = einrichten(argumente);
    expect(status).toBe(0);
    expect(env()).toMatchObject({ OPENBUCH_ART: art, DOMAIN: name, COMPOSE_FILE: dateien });
    expect(stdout).toContain(`https://${name}`);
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
    expect(einrichten(["--lokal"], { PROBE_COMPOSE: "2.24.3" }).stderr).toMatch(/2\.24\.3 ist zu alt/);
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

  // Sonst liefe die alte Version mit den Daten der neuen und meldete Erfolg
  test.each(["update", "zurueck"])("scheitert das Einspielen nach %s, startet nichts, bis der Weg zurück fertig ist", (weg) => {
    writeFileSync(join(probe, "backup-geht"), "");
    if (weg === "update") writeFileSync(join(probe, "app-kaputt"), "");
    else expect(openbuch("update", "1.4.0").status).toBe(0);
    writeFileSync(join(probe, "restore-kaputt"), "");
    const ja = (befehl: string) => lauf([join(ordner, "openbuch.sh"), befehl], { input: "ja\n", env: { OPENBUCH_WARTEN: "0" } });
    expect(weg === "update" ? lauf([join(ordner, "openbuch.sh"), "update", "1.4.0"], { env: { OPENBUCH_WARTEN: "0" } }).status : ja("zurueck").status).toBe(1);
    rmSync(join(probe, "app-kaputt"), { force: true });
    expect(env().OPENBUCH_VERSION).toBe("1.3.0");

    writeFileSync(join(probe, "docker.log"), "");
    expect(openbuch("start").stderr).toContain("Der Weg zurück ist fehlgeschlagen");
    expect(einrichten(["--lokal"]).status).toBe(1);
    expect(readFileSync(join(probe, "docker.log"), "utf8")).not.toMatch(/up -d --remove-orphans/);
    for (const befehl of ["sichern", "update", "wiederherstellen"]) expect(openbuch(befehl).stderr).toContain("Erst: ./openbuch.sh zurueck");
    const { stdout } = openbuch("status");
    expect(stdout).toContain("weiter mit ./openbuch.sh zurueck");
    expect(stdout).not.toContain("./openbuch.sh start");

    rmSync(join(probe, "restore-kaputt"));
    expect(openbuch("start")).toMatchObject({ status: 0, stdout: expect.stringContaining("OpenBuch 1.3.0 läuft wieder") });
    expect(existsSync(join(ordner, ".vorher"))).toBe(false);
    expect(readFileSync(join(probe, "docker.log"), "utf8")).toContain("restore 4567abcd");
  });

  // Das Backup-Image der alten Version kennt weitere Firmen nicht und lässt ihre Datenbanken stehen
  test("zurueck legt Firmen beiseite, die es im alten Stand noch nicht gab, und lässt die übrigen", () => {
    writeFileSync(join(probe, "backup-geht"), "");
    writeFileSync(join(probe, "firmen"), "haben_firma_2\nhaben_zentrale\n");
    expect(openbuch("update", "1.4.0").status).toBe(0);
    expect(readFileSync(join(ordner, ".vorher", "firmen"), "utf8")).toBe("haben_firma_2\nhaben_zentrale\n");
    writeFileSync(join(probe, "firmen"), "haben_firma_2\nhaben_firma_3\nhaben_zentrale\n");
    const zurueck = () => lauf([join(ordner, "openbuch.sh"), "zurueck"], { input: "ja\n" });
    const umbenannt = () =>
      [...readFileSync(join(probe, "docker.log"), "utf8").matchAll(/ALTER DATABASE "(\w+)" RENAME TO "\1_\d{14}"/g)].map(([, name]) => name);
    expect(zurueck()).toMatchObject({ status: 0, stdout: expect.stringContaining("kennt die Datenbank haben_firma_3 nicht") });
    expect(umbenannt()).toEqual(["haben_firma_3"]);

    // Von einer Version aus aktualisiert, die nur eine Firma konnte: Es gibt keine Liste, also ist jede neuer
    expect(openbuch("update", "1.4.0").status).toBe(0);
    rmSync(join(ordner, ".vorher", "firmen"));
    writeFileSync(join(probe, "docker.log"), "");
    expect(zurueck().status).toBe(0);
    expect(umbenannt()).toEqual(["haben_firma_2", "haben_firma_3", "haben_zentrale"]);
  });

  test("Notfallblatt: der Schlüssel der Belegdateien steht darauf, auch aus einer Datei, und kommt er später dazu, erinnert status", () => {
    const blatt = join(ordner, "openbuch.sh");
    imTerminal(`'${blatt}' notfallblatt`, "ja\n");
    expect(openbuch("status").stdout).not.toContain("Notfallblatt:");
    writeFileSync(join(ordner, ".env"), `${readFileSync(join(ordner, ".env"), "utf8")}STORAGE_ENCRYPTION_KEY=neu\n`);
    expect(openbuch("status").stdout).toContain("Notfallblatt:    für die heutigen Schlüssel nicht bestätigt");
    expect(openbuch("notfallblatt").stdout).toContain("\n STORAGE_ENCRYPTION_KEY=neu\n");

    writeFileSync(join(ordner, ".env"), readFileSync(join(ordner, ".env"), "utf8").replace("STORAGE_ENCRYPTION_KEY=neu\n", ""));
    expect(openbuch("notfallblatt").stdout).not.toContain("STORAGE_ENCRYPTION_KEY");
    writeFileSync(join(ordner, "compose.override.yml"), "services:\n  app:\n    environment:\n      STORAGE_ENCRYPTION_KEY_FILE: /run/secrets/storage-key\n");
    expect(openbuch("notfallblatt").stdout).toContain("\n STORAGE_ENCRYPTION_KEY=schluessel-aus-datei\n");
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
  type Compose = { services: Record<string, { image?: string }>; networks?: object };
  const lesen = (datei: string) => Bun.YAML.parse(readFileSync(join(import.meta.dirname, datei), "utf8")) as Compose;

  test("openbuch.sh nennt die Vorlagen, die zu einer Installation gehören", () => {
    expect(readFileSync(join(import.meta.dirname, "openbuch.sh"), "utf8")).toContain(`VORLAGEN="${DATEIEN.filter((d) => d !== "openbuch.sh").join(" ")}"\n`);
  });

  test("Caddy kommt in der festen Version des Instanzen-Werkzeugs", () => {
    const [, version] = /CADDY_IMAGE = "(.*)"/.exec(readFileSync(join(import.meta.dirname, "instanzen/version.ts"), "utf8"))!;
    expect(lesen("compose.openbuch.yml").services.caddy!.image).toMatch(new RegExp(`^${version}@sha256:[0-9a-f]{64}$`));
  });

  // Die Images aus deploy/db und deploy/backup bauen in ihrem Ordner und sehen die Dateien im Hauptordner nicht
  test.each(["db", "backup", "texterkennung"])("Lizenz und Herkunft in deploy/%s sind die des Repositorys", (ordner) => {
    for (const datei of ["LICENSE", "NOTICE"])
      expect(readFileSync(join(import.meta.dirname, ordner, datei), "utf8")).toBe(readFileSync(join(import.meta.dirname, "..", datei), "utf8"));
  });

  // Fehlte ein Dienst, liefe er nach einem Update mit latest weiter statt mit der festen Version
  test("compose.openbuch.yml legt jedes unserer Images aus compose.yml fest", () => {
    const eigene = Object.entries(lesen("compose.yml").services).flatMap(([dienst, { image }]) => (image?.includes("codextde") ? [dienst] : []));
    const { caddy: _, texterkennung, ...fest } = lesen("compose.openbuch.yml").services;
    expect(Object.keys(fest).sort()).toEqual(eigene.sort());
    for (const { image } of Object.values({ ...fest, texterkennung })) expect(image).toContain(":${OPENBUCH_VERSION");
  });

  test("die Texterkennung startet nur auf Wunsch und kommt weder ins Internet noch an Datenbank und Belege", () => {
    const { services, networks } = lesen("compose.openbuch.yml");
    expect(services.texterkennung).toMatchObject({ profiles: ["texterkennung"], networks: ["texterkennung"], read_only: true, cap_drop: ["ALL"] });
    expect(services.texterkennung).not.toHaveProperty("volumes");
    expect(networks).toEqual({ texterkennung: { internal: true } });
    // Die App behält das Netz mit Datenbank und Proxy
    expect(services.app).toMatchObject({ networks: ["default", "texterkennung"] });
  });
});
