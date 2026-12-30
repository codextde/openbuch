import { definePlugin } from "nitro";
import { db } from "../db/index.ts";
import { logTriggerIntegrity } from "../db/trigger-inventory.ts";
import { mehrereFirmen } from "../firmen/kontext.ts";
import { inJederFirma } from "../firmen/verzeichnis.ts";

export default definePlugin(() => {
  // Mit Befund als Warnung, sonst ginge die Zeile bei HABEN_LOG_LEVEL=warn unter
  inJederFirma((firma) => {
    const wo = mehrereFirmen() ? `Firma ${firma.nr}, ` : "";
    void logTriggerIntegrity(db, (line, befunde) => (befunde ? console.warn(wo + line) : console.info(wo + line))).catch(() =>
      console.error(`${wo}Sperrtrigger: Prüfung fehlgeschlagen; Datenbankzugriff prüfen.`),
    );
  });
});
