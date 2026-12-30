import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { gesamteUmgebung } from "../../env.ts";
import { type Firma, HAUPTFIRMA, inFirma } from "../../firmen/kontext.ts";
import { routeConsoleThroughLogger } from "../../log.ts";
import { storageContents, storageKeyId } from "../../storage.ts";
import { belegspeicherPruefen } from "./belegspeicher-start.ts";

// Läuft vor dem Server (deploy/entrypoint.sh, deploy/dev/start.sh): Passt der Bestand nicht, endet es mit Code 1, der Container startet nicht
routeConsoleThroughLogger({ component: "storage_check" });

/** Ohne Datenbank: Die weiteren Firmen kennt das Skript an ihren Verzeichnissen (firmen/ablage.ts) */
async function weitereFirmen(): Promise<Firma[]> {
  const ordner = await readdir(join(gesamteUmgebung().DOCUMENTS_DIR, "firmen")).catch(() => []);
  return ordner.filter((name) => /^\d+$/.test(name)).map((name) => ({ ...HAUPTFIRMA, nr: Number(name) }));
}

for (const firma of [HAUPTFIRMA, ...(await weitereFirmen())]) {
  const meldung = await inFirma(firma, async () => belegspeicherPruefen(await storageContents(), storageKeyId()));
  if (!meldung) continue;
  console.error(meldung);
  process.exit(1);
}
