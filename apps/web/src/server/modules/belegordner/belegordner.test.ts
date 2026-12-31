import { mkdir, mkdtemp, readdir, realpath, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { testDav, type TestDav } from "./test-webdav.ts";

const ACTOR = "inhaber";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** Gleiches Bild, anderer Inhalt der Datei */
const bild = (nr: number) => new Uint8Array(Buffer.concat([PNG, Buffer.from([nr])]));

/* Vom Ordner bis zum Beleg unter „Zu prüfen“; die Quellen selbst prüft quellen.test.ts */
describe.skipIf(!testDatabaseUrl)("Belegordner (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("./index.ts");
  let wurzel: string;
  const alt = new Date(Date.now() - 60_000);
  const legen = async (name: string, inhalt: Uint8Array | string) => {
    const pfad = join(wurzel, "scan", name);
    await writeFile(pfad, inhalt);
    await utimes(pfad, alt, alt);
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    wurzel = await realpath(await mkdtemp(join(tmpdir(), "belegordner-")));
    process.env.OPENBUCH_BELEGORDNER = wurzel;
    m = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    m?.setDavAbruf(null);
    delete process.env.OPENBUCH_BELEGORDNER;
    await rm(wurzel, { recursive: true, force: true });
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_belegordner_dateien, openbuch_belegordner, documents cascade`;
    await rm(join(wurzel, "scan"), { recursive: true, force: true });
    await mkdir(join(wurzel, "scan"));
  });

  const lokal = () => m.ordnerSpeichern(ACTOR, { art: "ordner", name: "Scanner", adresse: "/scan/" });
  const belege = () => sql`select filename, note from documents order by filename`;

  it("legt Belege an, verschiebt die Dateien und nimmt nichts doppelt", async () => {
    const { id } = await lokal();
    await legen("a.png", bild(1));
    await legen("b.png", bild(2));
    await legen("text.docx", "kein Beleg");
    expect(await m.ordnerAbrufen(id)).toEqual({ neu: 2, doppelt: 0, abgelehnt: 1, warten: 0 });
    expect(await belege()).toEqual([
      { filename: "a.png", note: "Aus dem Belegordner „Scanner“" },
      { filename: "b.png", note: "Aus dem Belegordner „Scanner“" },
    ]);
    expect(await readdir(join(wurzel, "scan"))).toEqual(expect.arrayContaining(["text.docx", "Übernommen"]));
    // Dieselbe Datei unter anderem Namen, und die abgelehnte liegt noch da
    await legen("kopie.png", bild(1));
    expect(await m.ordnerAbrufen(id)).toEqual({ neu: 0, doppelt: 1, abgelehnt: 0, warten: 0 });
    expect(await belege()).toHaveLength(2);
    const { ordner } = await m.ordnerUebersicht();
    expect(ordner[0]).toMatchObject({ name: "Scanner", adresse: "scan", letzterFehler: "", laeuft: false });
    expect(ordner[0]!.dateien.map((d) => [d.name, d.ergebnis]).sort()).toEqual([
      ["a.png", "uebernommen"],
      ["b.png", "uebernommen"],
      ["kopie.png", "doppelt"],
      ["text.docx", "abgelehnt"],
    ]);
  });

  it("macht nach einem Abbruch vor dem Verschieben weiter, ohne zweiten Beleg", async () => {
    const { id } = await lokal();
    await legen("a.png", bild(1));
    // Der Unterordner ist eine Datei: Verschieben scheitert, der Beleg ist schon da
    await writeFile(join(wurzel, "scan", "Übernommen"), "");
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("a.png: „Übernommen“ in „scan“ ist kein Ordner.");
    expect((await m.ordnerUebersicht()).ordner[0]!.letzterFehler).toContain("ist kein Ordner");
    await rm(join(wurzel, "scan", "Übernommen"));
    expect(await m.ordnerAbrufen(id)).toEqual({ neu: 0, doppelt: 0, abgelehnt: 0, warten: 0 });
    expect(await belege()).toHaveLength(1);
    expect(await readdir(join(wurzel, "scan"))).toEqual(["Übernommen"]);
  });

  it("nimmt eine zurückgelegte Datei noch einmal, wenn ihr Beleg gelöscht ist", async () => {
    const { id } = await lokal();
    const zurueck = () => rename(join(wurzel, "scan", "Übernommen", "a.png"), join(wurzel, "scan", "a.png"));
    await legen("a.png", bild(1));
    await m.ordnerAbrufen(id);
    // Solange der Beleg da ist, kommt sie nur wieder weg
    await zurueck();
    expect(await m.ordnerAbrufen(id)).toEqual({ neu: 0, doppelt: 0, abgelehnt: 0, warten: 0 });
    await sql`delete from documents`;
    for (const _ of [1, 2]) {
      await zurueck();
      expect(await m.ordnerAbrufen(id)).toEqual({ neu: 1, doppelt: 0, abgelehnt: 0, warten: 0 });
      expect(await belege()).toHaveLength(1);
      await sql`delete from documents`;
    }
    expect(await readdir(join(wurzel, "scan"))).toEqual(["Übernommen"]);
  });

  it("wartet über WebDAV, bis eine Datei fertig hochgeladen ist, auch wenn der Server keine Zeit nennt", async () => {
    const datei = "/dav/Belege/r.png";
    const dav: TestDav = { benutzer: "erika", passwort: "app-passwort", geaendert: null, dateien: new Map([["/dav/Belege/", null]]) };
    m.setDavAbruf(testDav(dav));
    const eingabe = { art: "webdav" as const, name: "Nextcloud", adresse: "https://cloud.example/dav/Belege", benutzer: "erika", passwort: "app-passwort" };
    const { id } = await m.ordnerSpeichern(ACTOR, eingabe);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      const spaeter = async (inhalt: Uint8Array) => {
        dav.dateien.set(datei, inhalt);
        vi.setSystemTime(Date.now() + 120_000);
        return m.ordnerAbrufen(id);
      };
      expect(await spaeter(bild(4).slice(0, 40))).toMatchObject({ neu: 0, warten: 1 });
      expect(await spaeter(bild(4))).toMatchObject({ neu: 0, warten: 1 });
      expect(await spaeter(bild(4))).toMatchObject({ neu: 1, warten: 0 });
    } finally {
      vi.useRealTimers();
    }
    expect(await sql`select size::int from documents`).toEqual([{ size: bild(4).length }]);
  });

  it("holt über WebDAV, hält das Passwort zurück und schickt es keinem anderen Server", async () => {
    const dav: TestDav = {
      benutzer: "erika",
      passwort: "app-passwort",
      dateien: new Map([
        ["/dav/Belege/", null],
        ["/dav/Belege/r.png", bild(3)],
      ]),
    };
    m.setDavAbruf(testDav(dav));
    const eingabe = { art: "webdav" as const, name: "Nextcloud", adresse: "https://cloud.example/dav/Belege", benutzer: "erika", passwort: "app-passwort" };
    await expect(m.ordnerSpeichern(ACTOR, { ...eingabe, passwort: "falsch" })).rejects.toThrow("App-Passwort");
    await expect(m.ordnerSpeichern(ACTOR, { ...eingabe, adresse: "http://cloud.example.com/dav" })).rejects.toThrow("eigenen Netz");
    const { id } = await m.ordnerSpeichern(ACTOR, eingabe);
    expect(await m.ordnerAbrufen(id)).toMatchObject({ neu: 1 });
    expect([...dav.dateien.keys()]).toContain("/dav/Belege/Übernommen/r.png");
    expect(JSON.stringify(await m.ordnerUebersicht())).not.toContain("app-passwort");
    await expect(m.ordnerSpeichern(ACTOR, { ...eingabe, id, adresse: "https://andere.example/dav", passwort: "" })).rejects.toThrow("Trag das Passwort ein.");
    await expect(m.ordnerSpeichern(ACTOR, { ...eingabe, id, name: "Wolke", passwort: "" })).resolves.toEqual({ id });
    await expect(m.ordnerSpeichern(ACTOR, eingabe)).rejects.toThrow("überwacht schon „Wolke“");
    expect(await m.runDueBelegordner()).toEqual({ neu: 0, fehler: [] });
    await m.ordnerEntfernen(ACTOR, id);
    expect(await belege()).toHaveLength(1);
  });
});
