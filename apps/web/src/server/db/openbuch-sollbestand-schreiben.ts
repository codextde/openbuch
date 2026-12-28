import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { frischeDatenbank } from "./frische-datenbank.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { abweichungVon, LISTEN } from "./openbuch-sollbestand.ts";
import { readTriggerInventory } from "./trigger-inventory.ts";

// Aufruf: TEST_DATABASE_URL=… bun run db:openbuch-sollbestand, nach jeder neuen Migration in drizzle-openbuch/
await frischeDatenbank(async (client) => {
  const db = drizzle(client);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../drizzle", import.meta.url)) });
  const vorher = await readTriggerInventory(db);
  await openbuchMigrieren(client, fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url)));
  const abweichung = abweichungVon(vorher, await readTriggerInventory(db));
  const datei = fileURLToPath(new URL("./openbuch-sollbestand.json", import.meta.url));
  const formatiert = spawnSync(process.execPath, ["--bun", "biome", "format", "--stdin-file-path", datei], {
    input: JSON.stringify(abweichung),
    encoding: "utf8",
    cwd: fileURLToPath(new URL("../../../../../", import.meta.url)),
  });
  if (formatiert.status !== 0) throw new Error(`Sollbestand konnte nicht formatiert werden: ${formatiert.stderr}`);
  writeFileSync(datei, formatiert.stdout);
  console.info(LISTEN.map((liste) => `${liste}: ${abweichung[liste].ohne.length} weg oder geändert, ${abweichung[liste].dazu.length} dazu`).join("; "));
});
