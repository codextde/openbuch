import type { Tx } from "../../../db/index.ts";
import { zahlungsangabenUebernehmen } from "../../bank/index.ts";
import { copyBelegangaben } from "../zuwendungen.ts";
import { vorsteuerVorherUebernehmen } from "./vorsteuer.ts";
import { weitereDateienUebernehmen } from "./weitere-dateien.ts";

/** Was OpenBuch bei „Neu erfassen“ vom stornierten Beleg mitnimmt: Angaben, Dateien, Zahlungsangaben und Vorsteueranteile, denn es ist dieselbe Rechnung */
export async function neuerfassungErgaenzen(
  tx: Tx,
  altId: string,
  neu: { id: string; sha256: string },
  positionen: Parameters<typeof copyBelegangaben>[3],
): Promise<void> {
  await copyBelegangaben(tx, altId, neu.id, positionen);
  await weitereDateienUebernehmen(tx, altId, neu);
  await zahlungsangabenUebernehmen(tx, altId, neu.id);
  await vorsteuerVorherUebernehmen(tx, altId, neu.id);
}
