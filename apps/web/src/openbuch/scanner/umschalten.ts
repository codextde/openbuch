import { angefangeneSeiten, raeumeAblage, reiheAufDemGeraet } from "./ablage.ts";
import { type Besitzer, gehoert, schalteOhneNetz } from "./einstellung.ts";

/**
 * Schaltet „Ohne Netz scannen“ für diesen Zugang in dieser Firma um. Ausschalten geht erst, wenn nichts mehr von ihm wartet; was
 * andere Zugänge oder Firmen auf dem Gerät haben, bleibt. Im offenen Scanner (`imScanner`) stehen angefangene Seiten auch im Fenster.
 */
export async function schalteGeraet(wer: Besitzer, an: boolean, imScanner = false): Promise<void> {
  if (an) return schalteOhneNetz(wer, true);
  if ((await reiheAufDemGeraet.wartende()).some((scan) => gehoert(scan, wer)))
    throw new Error("Auf diesem Gerät warten noch Belege. Lade sie erst hoch, dann lässt es sich ausschalten.");
  if (!imScanner && (await angefangeneSeiten(wer)).length > 0)
    throw new Error("Auf diesem Gerät liegt noch ein angefangener Beleg. Lade ihn erst hoch, dann lässt es sich ausschalten.");
  await schalteOhneNetz(wer, false);
  await raeumeAblage(wer);
}
