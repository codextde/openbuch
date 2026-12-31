import { angefangeneBelege, raeumeAblage, reiheAufDemGeraet } from "./ablage.ts";
import { type Besitzer, gehoert, schalteOhneNetz } from "./einstellung.ts";

/**
 * Schaltet „Ohne Netz scannen“ für diesen Zugang in dieser Firma um. Ausschalten geht erst, wenn nichts mehr von ihm wartet; was
 * andere Zugänge oder Firmen auf dem Gerät haben, bleibt. Der Beleg, der gerade im Scanner offen ist (`offener`), steht auch dort im Fenster.
 */
export async function schalteGeraet(wer: Besitzer, an: boolean, offener?: string): Promise<void> {
  if (an) return schalteOhneNetz(wer, true);
  if ((await reiheAufDemGeraet.wartende()).some((scan) => gehoert(scan, wer)))
    throw new Error("Auf diesem Gerät warten noch Belege. Lade sie erst hoch, dann lässt es sich ausschalten.");
  if ((await angefangeneBelege(wer)).some((beleg) => beleg !== offener))
    throw new Error("Auf diesem Gerät liegt noch ein angefangener Beleg. Lade ihn erst hoch, dann lässt es sich ausschalten.");
  await schalteOhneNetz(wer, false);
  await raeumeAblage(wer);
}
