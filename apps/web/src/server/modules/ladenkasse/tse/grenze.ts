import { TseError } from "./schnittstelle.ts";

const pause = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));

/** Ruft die TSE auf und wiederholt, solange sie es für aussichtsreich hält und die Zeit reicht */
export async function mitGrenze<T>(grenze: number, aufruf: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(grenze);
  const ende = Date.now() + grenze;
  const versuch = async (): Promise<T> => {
    try {
      return await aufruf(signal);
    } catch (error) {
      if (!(error instanceof TseError) || !error.wiederholen || Date.now() + error.warten >= ende) throw error;
      await pause(error.warten);
      return versuch();
    }
  };
  return versuch();
}
