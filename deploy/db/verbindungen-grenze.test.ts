import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

/* Wie viele Verbindungen PostgreSQL annimmt: genug für viele Firmen, aber nie statt einer eigenen Einstellung */

const ENTRYPOINT = readFileSync(join(import.meta.dirname, "entrypoint.sh"), "utf8");
/** Der letzte Abschnitt; davor geht es um Volumes und das Upgrade, die es nur im Container gibt */
const ABSCHNITT = ENTRYPOINT.slice(ENTRYPOINT.indexOf("# Je Firma eine Datenbank"));

// let: je Test ein eigener Ordner
let ordner = "";
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), "haben-db-grenze-"));
  mkdirSync(join(ordner, "bin"));
  writeFileSync(join(ordner, "bin", "docker-entrypoint.sh"), '#!/bin/sh\necho "$@"\n');
  chmodSync(join(ordner, "bin", "docker-entrypoint.sh"), 0o755);
});
afterEach(() => rmSync(ordner, { recursive: true, force: true }));

function start(argumente: string[], dateien: Record<string, string> = {}): string {
  for (const [name, inhalt] of Object.entries(dateien)) writeFileSync(join(ordner, name), inhalt);
  const { stdout, stderr } = spawnSync("bash", ["-Eeuo", "pipefail", "-c", ABSCHNITT, "entrypoint", ...argumente], {
    encoding: "utf8",
    env: { ...process.env, PGDATA: ordner, PATH: `${join(ordner, "bin")}:${process.env.PATH}` },
  });
  expect(stderr).toBe("");
  return stdout.trim();
}

const INITDB = "max_connections = 100\t\t\t# (change requires restart)\nshared_buffers = 128MB\n";

it("hebt die Vorgabe von initdb an, auch vor dem ersten Start", () => {
  expect(start(["postgres"])).toBe("postgres -c max_connections=200");
  expect(start([], { "postgresql.conf": INITDB, "postgresql.auto.conf": "work_mem = '8MB'\n" })).toBe("postgres -c max_connections=200");
});

it("lässt eine eigene Einstellung, wie sie ist", () => {
  expect(start(["postgres"], { "postgresql.conf": INITDB, "postgresql.auto.conf": "max_connections = '77'\n" })).toBe("postgres");
  expect(start(["postgres"], { "postgresql.conf": "max_connections=400\n", "postgresql.auto.conf": "" })).toBe("postgres");
  expect(start(["postgres", "-c", "max_connections=50"], { "postgresql.conf": INITDB })).toBe("postgres -c max_connections=50");
});

it("ergänzt eigene Argumente, statt sie zu ersetzen", () => {
  expect(start(["-c", "work_mem=8MB"], { "postgresql.conf": INITDB })).toBe("-c work_mem=8MB -c max_connections=200");
});
