import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { packen } from "../../../../website/openbuch/packen.ts";
import { hilfeAusliefern } from "./hilfe.ts";

const SKRIPT = 'document.documentElement.dataset.theme = "dark";';
const SEITE = `<!doctype html><title>Bank</title><script>${SKRIPT}</script><script src="/hilfe/_astro/seite.a1.js"></script>`;

describe("Auslieferung der Hilfe (hilfe.ts)", () => {
  let ordner: string;
  let hole: (pfad: string, headers?: Record<string, string>) => Promise<Response>;

  beforeAll(() => {
    ordner = mkdtempSync(join(tmpdir(), "hilfe-"));
    const gebaut = join(ordner, "gebaut");
    const dateien = {
      "index.html": "<title>Hilfe</title>",
      "bank.html": SEITE,
      "404.html": "<title>Fehlt</title>",
      "_astro/seite.a1.js": "1",
      "_astro/geist-latin.b2.woff2": "x",
      "pagefind/pagefind.js": "2",
      "pagefind/pagefind-ui.js": "3",
      "pagefind/fragment/de_1.pf_fragment": "4",
    };
    for (const [pfad, inhalt] of Object.entries(dateien)) {
      mkdirSync(dirname(join(gebaut, pfad)), { recursive: true });
      writeFileSync(join(gebaut, pfad), inhalt);
    }
    const quelle = join(ordner, "quelle");
    mkdirSync(quelle);
    writeFileSync(join(quelle, "bank.md"), '---\ntitle: "Bank"\ndescription: >-\n  Umsätze\n  zuordnen\n---\n\n# Bank\n\n## Kurs `EUR`\n');
    packen({ gebaut, quelle, ziel: join(ordner, "paket") });
    const antwort = hilfeAusliefern(join(ordner, "paket"));
    hole = (pfad, headers = {}) => antwort(new Request(`http://localhost${pfad}`, { headers }));
  });
  afterAll(() => rmSync(ordner, { recursive: true, force: true }));

  it("schickt Seiten gepackt, und ohne gzip im Klartext", async () => {
    const gepackt = await hole("/hilfe/bank.html", { "accept-encoding": "br, gzip" });
    expect(gepackt.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(new Uint8Array(await gepackt.arrayBuffer())).toString()).toBe(SEITE);
    const offen = await hole("/hilfe/bank.html");
    expect(offen.headers.get("content-encoding")).toBeNull();
    expect(offen.headers.get("vary")).toBe("Accept-Encoding");
    expect(await offen.text()).toBe(SEITE);
  });

  it("erlaubt nur eigene Dateien und genau die Skripte aus dem Build", async () => {
    const csp = (await hole("/hilfe/bank.html")).headers.get("content-security-policy")!;
    expect(csp).toContain(`'sha256-${createHash("sha256").update(SKRIPT).digest("base64")}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp.match(/script-src[^;]*/)![0]).not.toContain("unsafe-inline");
    expect(csp).not.toMatch(/https?:/);
  });

  it("lässt nur Dateien mit Prüfsumme im Namen dauerhaft im Cache", async () => {
    const cache = async (pfad: string) => (await hole(pfad)).headers.get("cache-control");
    expect(await cache("/hilfe/_astro/seite.a1.js")).toBe("public, max-age=31536000, immutable");
    expect(await cache("/hilfe/pagefind/fragment/de_1.pf_fragment")).toBe("public, max-age=31536000, immutable");
    expect(await cache("/hilfe/pagefind/pagefind.js")).toBe("no-cache");
    expect(await cache("/hilfe/")).toBe("no-cache");
  });

  it("antwortet mit 304, solange sich nichts geändert hat", async () => {
    const etag = (await hole("/hilfe/bank.html")).headers.get("etag")!;
    const nochmal = await hole("/hilfe/bank.html", { "if-none-match": etag });
    expect(nochmal.status).toBe(304);
    expect(await nochmal.text()).toBe("");
  });

  it("leitet ohne Schrägstrich weiter, sonst zeigten die Links der Startseite in die App", async () => {
    const antwort = await hole("/hilfe");
    expect([antwort.status, antwort.headers.get("location")]).toEqual([308, "/hilfe/"]);
    expect(await (await hole("/hilfe/")).text()).toBe("<title>Hilfe</title>");
  });

  it("Angriff: nur was der Build aufgelistet hat, kein Weg aus dem Ordner und keine Eigenschaft von Object", async () => {
    for (const pfad of [
      "fehlt.html",
      "inhalt.json",
      "bank.html.gz",
      "..%2f..%2fetc%2fpasswd",
      "%2e%2e/inhalt.json",
      "constructor",
      "__proto__",
      "_astro/geist-latin.b2.woff2",
      "pagefind/pagefind-ui.js",
    ])
      expect((await hole(`/hilfe/${pfad}`)).status, pfad).toBe(404);
  });

  it("legt Seiten und Abschnitte für die Schnellsuche der App dazu", async () => {
    expect(await (await hole("/hilfe/seiten.json")).json()).toEqual([
      { seite: "bank", titel: "Bank", worum: "Umsätze zuordnen", abschnitte: [["kurs-eur", "Kurs EUR"]] },
    ]);
  });

  it("sagt in einem Stand ohne gebaute Hilfe, was fehlt", async () => {
    const antwort = await hilfeAusliefern(undefined)(new Request("http://localhost/hilfe/"));
    expect(antwort.status).toBe(404);
    expect(await antwort.text()).toContain("bun run build");
  });
});
