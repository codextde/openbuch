/** Schreibt den Sollbestand der Sperren samt eigenen Migrationen für das Release: bun scripts/openbuch/sollbestand.ts <datei> */
import { writeFileSync } from "node:fs";
import { openbuchSollbestand } from "../../apps/web/src/server/db/openbuch-sollbestand.ts";

const datei = process.argv[2];
if (!datei) throw new Error("Aufruf: bun scripts/openbuch/sollbestand.ts <datei>");
writeFileSync(datei, `${JSON.stringify(openbuchSollbestand, null, 2)}\n`);
