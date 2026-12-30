/**
 * Packt die gebaute Hilfe für die Auslieferung: jede Datei einmal, Text nur mit gzip (jede Seite trägt das ganze Menü, ungepackt wären
 * es über 80 MB), dazu ein Verzeichnis mit Typ, Prüfsumme und den erlaubten Skripten im HTML und die Liste der Seiten für die Schnellsuche.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import type { HilfeDatei, HilfeInhalt } from "../../apps/web/src/server/hilfe.ts";
import { seitenliste } from "./seitenliste.ts";

const TYPEN: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".pagefind": "application/wasm",
};
const TEXT = [".html", ".css", ".js", ".json", ".md", ".svg", ".txt"];

/** Liegt im Build, lädt aber keine Seite: weitere Oberflächen der Suche und die Schrift, die openbuch/src/styles/hilfe.css ersetzt */
const UNGENUTZT = /^pagefind\/pagefind-(?:ui|modular-ui|component-ui|highlight)\.|^_astro\/geist-/;

/** Diese Namen tragen eine Prüfsumme ihres Inhalts */
const FEST = /^_astro\/|^pagefind\/(?:fragment|index)\//;

const sha256 = (inhalt: Uint8Array | string) => createHash("sha256").update(inhalt).digest("base64");

/** Prüfsummen der Skripte, die im HTML stehen, für script-src */
const skripteIn = (html: string) =>
  [...html.matchAll(/<script(?![^>]*\ssrc=)(?![^>]*type="application\/)[^>]*>([\s\S]+?)<\/script>/g)].map(([, code]) => sha256(code!));

/** Was axe an den Seiten von Starlight bemängelt (WCAG 2.2 AA und Best Practices; e2e/hilfe.spec.ts) */
const NACHBESSERN: readonly [RegExp, string][] = [
  // Der Name des Suchknopfs kommt aus seinem Text, sonst passte das sichtbare Kürzel nicht zu ihm (2.5.3); am Handy versteckt ihn hilfe.css nur für Augen
  [/(<button data-open-modal[^>]*?) aria-label="[^"]*"/g, "$1"],
  [/<span class="sl-hidden md:sl-block" aria-hidden="true"/g, '<span class="hilfe-suchtext"'],
  // Leere Ecke einer Tabelle ist keine Überschrift
  [/<th((?:\s[^>]*)?)>\s*<\/th>/g, "<td$1></td>"],
  // Hinweise im Text sind keine Bereiche der Seite: Zwei gleiche „Wichtig“ stünden sonst zweimal in der Liste der Bereiche
  [/<aside (?=aria-label="[^"]*" class="starlight-aside)/g, '<aside role="note" '],
  // Codeblöcke rollen mit der Tastatur; das Skript dazu nimmt es zurück, wo nichts zu rollen ist
  [/<pre (?=data-language=|id="cg-)/g, '<pre tabindex="0" '],
  // Die Kästchen der Checklisten lassen sich nicht ankreuzen: Zeichen statt Feld ohne Namen
  [/<input type="checkbox" disabled>/g, '<span class="hilfe-kaestchen"></span>'],
];
const nachbessern = (html: string) => NACHBESSERN.reduce((stand, [muster, ersatz]) => stand.replace(muster, ersatz), html);

export function packen({ gebaut, quelle, ziel }: { gebaut: string; quelle: string; ziel: string }): void {
  rmSync(ziel, { recursive: true, force: true });
  const skripte = new Set<string>();
  const verzeichnis: Record<string, HilfeDatei> = {};
  const ablegen = (pfad: string, inhalt: Uint8Array) => {
    const endung = extname(pfad);
    const gepackt = TEXT.includes(endung);
    if (endung === ".html") for (const skript of skripteIn(new TextDecoder().decode(inhalt))) skripte.add(skript);
    const datei = gepackt ? `${pfad}.gz` : pfad;
    mkdirSync(dirname(join(ziel, datei)), { recursive: true });
    writeFileSync(join(ziel, datei), gepackt ? gzipSync(inhalt, { level: 9 }) : inhalt);
    verzeichnis[pfad] = {
      datei,
      typ: TYPEN[endung] ?? "application/octet-stream",
      etag: sha256(inhalt).slice(0, 22),
      ...(FEST.test(pfad) ? { fest: true } : {}),
    };
  };
  for (const eintrag of readdirSync(gebaut, { recursive: true, withFileTypes: true })) {
    if (!eintrag.isFile()) continue;
    const pfad = join(eintrag.parentPath, eintrag.name)
      .slice(gebaut.length + 1)
      .replaceAll("\\", "/");
    if (UNGENUTZT.test(pfad)) continue;
    const inhalt = readFileSync(join(gebaut, pfad));
    ablegen(pfad, pfad.endsWith(".html") ? new TextEncoder().encode(nachbessern(inhalt.toString("utf8"))) : inhalt);
  }
  ablegen("seiten.json", new TextEncoder().encode(JSON.stringify(seitenliste(quelle))));
  const inhalt: HilfeInhalt = { skripte: [...skripte].sort(), dateien: verzeichnis };
  writeFileSync(join(ziel, "inhalt.json"), JSON.stringify(inhalt));
}
