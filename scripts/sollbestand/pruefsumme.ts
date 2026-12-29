/*
 * Prüfsumme des Sollbestands der Sperren (#1683), wie „Kette prüfen“ sie für den eigenen Bestand zeigt.
 * Aufruf: bun scripts/sollbestand/pruefsumme.ts [datei]; ohne Datei der Bestand mit den Migrationen von OpenBuch,
 * mit --bestand statt der Prüfsumme dieser Bestand selbst.
 * Der Release-Workflow hängt die Datei an das GitHub-Release und schreibt die Ausgabe in die Release Notes.
 */
import { readFileSync } from "node:fs";
import { openbuchSollbestand } from "../../apps/web/src/server/db/openbuch-sollbestand.ts";
// Das Paket liegt nur bei der App (bunfig.toml: linker isolated), der Hauptordner sieht es nicht
import type { Sollbestand } from "../../apps/web/node_modules/@speicherstadt/gobd-kern/src/sperren/bestand.ts";
import { pruefsumme } from "../../apps/web/node_modules/@speicherstadt/gobd-kern/src/sperren/pruefsumme.ts";

const [datei] = process.argv.slice(2);
if (datei === "--bestand") console.log(JSON.stringify(openbuchSollbestand, null, 1));
else console.log(pruefsumme(datei ? (JSON.parse(readFileSync(datei, "utf8")) as Sollbestand) : (openbuchSollbestand as Sollbestand)));
