import { readFileSync, writeFileSync } from "node:fs";
import { PASSWORT_MIN } from "../../apps/web/src/lib/passwort.ts";
import { haeufigkeitsHash, normalisiert } from "../../apps/web/src/server/passwort-liste.ts";

/*
 * Schreibt die Liste häufiger Passwörter für die Prüfung ohne Netz (apps/web/src/server/passwort-liste.ts) neu.
 * Aufruf: bun scripts/passwoerter/schreiben.ts <liste.txt>:<erste n Zeilen> …
 * Quelle sind die Listen aus https://github.com/danielmiessler/SecLists (Passwords/Common-Credentials, MIT). Gespeichert sind
 * nur gekürzte Hashes: Die Listen enthalten Namen und E-Mail-Adressen echter Menschen.
 */

const ZIEL = new URL("../../apps/web/src/server/haeufige-passwoerter.json", import.meta.url);
const JE_ZEILE = 18;

const passwoerter = process.argv
  .slice(2)
  .flatMap((angabe) => {
    const [datei, anzahl] = angabe.split(/:(?=\d+$)/);
    return readFileSync(datei!, "utf8")
      .split(/\r?\n/)
      .slice(0, Number(anzahl ?? Infinity));
  })
  .map(normalisiert)
  .filter((passwort) => passwort.length >= PASSWORT_MIN && !passwort.includes("@"));
const hashes = [...new Set(passwoerter.map(haeufigkeitsHash))].sort();
if (hashes.length < 1000) throw new Error("Zu wenige Einträge, fehlt eine Liste?");
const bloecke = Array.from({ length: Math.ceil(hashes.length / JE_ZEILE) }, (_, i) => hashes.slice(i * JE_ZEILE, (i + 1) * JE_ZEILE).join(""));
const quelle = "SecLists, Copyright (c) 2018 Daniel Miessler, MIT License, https://github.com/danielmiessler/SecLists";
writeFileSync(ZIEL, `${JSON.stringify({ quelle, hashes: bloecke }, null, 2)}\n`);
console.log(`${hashes.length} Passwörter`);
