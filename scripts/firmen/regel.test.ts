import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { beimLaden } from "./regel.ts";

const web = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const was = (code: string) => beimLaden("modul.ts", code).map((v) => v.was);

describe("Zugriff auf die Firma beim Laden", () => {
  it.each([
    ["const gilt = notExists(db.select().from(t));", "db"],
    ["const gilt = db.select().from(t) as unknown as SQL;", "db"],
    ["export const ordner = join(env().DOCUMENTS_DIR, 'x');", "env()"],
    ["class Ablage { static ordner = env().DOCUMENTS_DIR; }", "env()"],
  ])("meldet %s", (code, erwartet) => {
    expect(was(code)).toEqual([erwartet]);
  });

  it.each([
    "const gilt = () => notExists(db.select().from(t));",
    "async function lies(q: Db = db) { return q.select().from(t); }",
    "class Ablage { ordner = env().DOCUMENTS_DIR; lies() { return db.select(); } }",
    "type Abfrage = typeof db.select;",
    "export { db } from './index.ts';",
  ])("lässt %s zu", (code) => {
    expect(was(code)).toEqual([]);
  });

  it("kommt in keinem Modul vor, das der Server lädt", () => {
    const dateien = readdirSync(join(web, "src"), { recursive: true, encoding: "utf8" }).filter(
      (datei) => /\.tsx?$/.test(datei) && !/\.test\.tsx?$|(^|\/)test-|(^|\/)testdaten\//.test(datei),
    );
    expect(dateien.length).toBeGreaterThan(1000);
    const verstoesse = dateien.flatMap((datei) => {
      const code = readFileSync(join(web, "src", datei), "utf8");
      return beimLaden(datei, code).map((v) => `${datei}:${code.slice(0, v.start).split("\n").length} ${v.was}`);
    });
    expect(verstoesse, "Als Funktion schreiben, damit erst der Aufruf die Firma braucht (regel.ts)").toEqual([]);
  });
});
