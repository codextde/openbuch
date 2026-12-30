import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import type Postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";
import { ablegen, dumpAblegen, neuerStand, programm, pruefen, type Stand, zusammenfassung } from "./test-pruefen.ts";

// Das Paket gehört zu apps/web
const postgres = (createRequire(new URL("../../apps/web/package.json", import.meta.url))("postgres") as { default: typeof Postgres }).default;

/* Mehrere Firmen im Backup: jede Datenbank einzeln abgelegt, geprüft und eingespielt, mit den Belegen aus ihrem Ordner */

const ENDE = "\n--\n-- PostgreSQL database dump complete\n--\n";

describe.skipIf(!testDatabaseUrl)("Backup mit mehreren Firmen", () => {
  const arbeit = mkdtempSync(join(tmpdir(), "openbuch-firmen-backup-"));
  const url = new URL(testDatabaseUrl || "postgres://ohne-datenbank/test");
  const haupt = `${url.pathname.slice(1)}_sicherung`;
  const zweite = `${haupt}_firma_2`;
  const zentrale = `${haupt}_zentrale`;
  // Die Datenbank des Workers legt erst setupTestDb an, hier braucht es sie nicht
  const db = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => undefined });
  const zu = (name: string) => postgres(Object.assign(new URL(url), { pathname: `/${name}` }).toString(), { max: 1, onnotice: () => undefined });
  const datenbanken = async () =>
    (await db<{ datname: string }[]>`select datname from pg_database where starts_with(datname, ${haupt}) order by datname`).map((d) => d.datname);
  const alleWeg = async () => {
    for (const name of await datenbanken()) await db.unsafe(`drop database "${name}" with (force)`);
  };
  const anlegen = async (name: string, inhalt: string) => {
    await db.unsafe(`create database "${name}"`);
    const sql = zu(name);
    await sql.unsafe(`create table probe (inhalt text); insert into probe values ('${inhalt}')`);
    await sql.end();
  };
  const inhalt = async (name: string) => {
    const sql = zu(name);
    const [zeile] = await sql<{ inhalt: string }[]>`select inhalt from probe`;
    await sql.end();
    return zeile?.inhalt;
  };
  const env = { PGDATABASE: haupt };

  beforeAll(alleWeg);
  beforeEach(async () => {
    await anlegen(haupt, "erste");
    await anlegen(zweite, "zweite");
    await anlegen(zentrale, "zentrale");
  });
  afterEach(alleWeg);
  afterAll(async () => {
    await db.end();
    rmSync(arbeit, { recursive: true, force: true });
  });

  it("legt je Datenbank einen eigenen Dump ab, umbenannte alte Stände nicht", async () => {
    await anlegen(`${zweite}_20260101000000`, "alt");
    const s = neuerStand(arbeit);
    programm(s.bin, "pg_dump", `#!/bin/sh\necho "-- $PGDATABASE"\nprintf '%s' '${ENDE}'\n`);
    const lauf = ablegen(s, env);
    expect(lauf.stderr).toBe("");
    expect(lauf.status).toBe(0);
    const dump = (ordner: string) =>
      gunzipSync(readFileSync(join(s.stand, ordner, "haben.sql.gz")))
        .toString()
        .split("\n")[0];
    expect(dump("")).toBe(`-- ${haupt}`);
    expect(readdirSync(join(s.stand, "firmen")).sort()).toEqual([zweite, zentrale]);
    expect(dump(`firmen/${zweite}`)).toBe(`-- ${zweite}`);
    expect(dump(`firmen/${zentrale}`)).toBe(`-- ${zentrale}`);
  }, 60_000);

  const beleg = Buffer.from("%PDF-1.7 Beleg der zweiten Firma");
  const sha = createHash("sha256").update(beleg).digest("hex");
  const firmaAblegen = (s: Stand, name: string, sql: string) => {
    mkdirSync(join(s.stand, "firmen", name), { recursive: true });
    writeFileSync(join(s.stand, "firmen", name, "haben.sql.gz"), gzipSync(sql + ENDE));
  };

  it("der Test-Restore prüft jede Firma mit den Belegen aus ihrem Ordner", () => {
    const s = neuerStand(arbeit);
    dumpAblegen(s, "create table probe (inhalt text);");
    firmaAblegen(s, zweite, `create table documents (sha256 text); insert into documents values ('${sha}');`);
    // Unter der ersten Firma zählt er nicht
    mkdirSync(join(s.snapshot, "belege", sha.slice(0, 2)), { recursive: true });
    writeFileSync(join(s.snapshot, "belege", sha.slice(0, 2), sha), beleg);
    const ohne = pruefen(s, env);
    expect(ohne.status).toBe(1);
    expect(ohne.stderr).toContain(`Datenbank ${zweite}: Datei ${sha}`);

    mkdirSync(join(s.snapshot, "belege/firmen/2", sha.slice(0, 2)), { recursive: true });
    writeFileSync(join(s.snapshot, "belege/firmen/2", sha.slice(0, 2), sha), beleg);
    const lauf = pruefen(s, env);
    expect(lauf.stderr).not.toContain("Datenbank");
    expect(zusammenfassung(lauf)).toBe("1 Tabellen; 1 weitere Datenbanken ebenso");
  }, 60_000);

  /** einspielen kennt nur /belege; hier läuft es mit einem Ordner des Tests */
  function einspielen(s: Stand, belege: string) {
    const skripte = mkdtempSync(join(arbeit, "skripte-"));
    cpSync(join(import.meta.dirname, "belegschluessel"), join(skripte, "belegschluessel"));
    const code = readFileSync(join(import.meta.dirname, "einspielen"), "utf8").replaceAll(/(?<![\w$}])\/belege\b/g, belege);
    writeFileSync(join(skripte, "einspielen"), code);
    const umgebung = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: url.username, PGPASSWORD: url.password, ...env };
    return spawnSync("bash", [join(skripte, "einspielen"), s.stand, s.snapshot], { encoding: "utf8", env: umgebung });
  }

  // cp -t gibt es nur in GNU coreutils
  const mitGnu = spawnSync("cp", ["--version"]).status === 0;
  it.skipIf(!mitGnu)(
    "spielt alle Datenbanken gemeinsam ein und behält eine Firma, die der Stand nicht kennt",
    async () => {
      const dritte = `${haupt}_firma_3`;
      await anlegen(dritte, "dritte");
      const s = neuerStand(arbeit);
      const probe = (text: string) => `create table probe (inhalt text); insert into probe values ('${text}');`;
      dumpAblegen(s, probe("erste alt"));
      firmaAblegen(s, zweite, probe("zweite alt"));
      firmaAblegen(s, zentrale, probe("zentrale alt"));
      mkdirSync(join(s.snapshot, "belege/firmen/2/aa"), { recursive: true });
      writeFileSync(join(s.snapshot, "belege/firmen/2/aa/neu"), "neu");
      const belege = mkdtempSync(join(arbeit, "belege-"));
      for (const pfad of ["bb", "firmen/2/cc", "firmen/3/dd"]) {
        mkdirSync(join(belege, pfad), { recursive: true });
        writeFileSync(join(belege, pfad, "alt"), "alt");
      }

      const lauf = einspielen(s, belege);
      expect(lauf.stderr).toBe("");
      expect(lauf.status).toBe(0);
      expect(await Promise.all([haupt, zweite, zentrale].map(inhalt))).toEqual(["erste alt", "zweite alt", "zentrale alt"]);
      const uebrig = (await datenbanken()).filter((name) => ![haupt, zweite, zentrale].includes(name));
      expect(uebrig).toEqual([expect.stringMatching(new RegExp(`^${dritte}_\\d{14}$`))]);
      expect(await inhalt(uebrig[0]!)).toBe("dritte");
      expect(existsSync(join(belege, "bb"))).toBe(false);
      expect(existsSync(join(belege, "firmen/2/cc"))).toBe(false);
      expect(readFileSync(join(belege, "firmen/2/aa/neu"), "utf8")).toBe("neu");
      expect(readdirSync(join(belege, "firmen")).sort()).toEqual(["2", expect.stringMatching(/^3_\d{14}$/)]);
    },
    60_000,
  );

  it("ein beschädigter Dump einer Firma ändert nichts", async () => {
    const s = neuerStand(arbeit);
    dumpAblegen(s, "create table probe (inhalt text);");
    firmaAblegen(s, zweite, "gibt es nicht;");
    const belege = mkdtempSync(join(arbeit, "belege-"));
    const lauf = einspielen(s, belege);
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain("die bisherige Datenbank ist unverändert");
    expect(await datenbanken()).toEqual([haupt, zweite, zentrale]);
    expect(await inhalt(haupt)).toBe("erste");
  }, 60_000);
});
