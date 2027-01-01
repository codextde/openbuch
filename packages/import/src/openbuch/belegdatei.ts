import { ladeBegrenzt } from "../begrenzt-laden.ts";
import { noAnswerText } from "../fetch-timeout.ts";
import { PspApiError, type PspOptionen } from "./psp-abfrage.ts";

/** Die Datei wird auch beim nächsten Abruf zu groß sein */
export class BelegdateiZuGross extends Error {}

/** Lädt eine Belegdatei von der Adresse, die der Anbieter für kurze Zeit freigibt; der Schlüssel geht dorthin nicht mit */
export async function ladeBelegdatei(
  name: string,
  { baseUrl, fetch: eigenes }: Pick<PspOptionen, "baseUrl" | "fetch">,
  adresse: string,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!baseUrl && !adresse.startsWith("https://")) throw new PspApiError(`${name} nennt für die Datei keine sichere Adresse.`, 0);
  const holen = eigenes ?? globalThis.fetch;
  const nichtDa = (cause: unknown) => new PspApiError(noAnswerText(name, cause), 0);
  const antwort = await holen(adresse, { redirect: "error", signal: AbortSignal.timeout(60_000) }).catch((cause: unknown) => {
    throw nichtDa(cause);
  });
  if (!antwort.ok) throw new PspApiError(`${name} gibt die Datei nicht heraus (HTTP ${antwort.status}).`, antwort.status);
  const bytes = await ladeBegrenzt(antwort, maxBytes).catch((cause: unknown) => {
    throw nichtDa(cause);
  });
  if (!bytes) throw new BelegdateiZuGross();
  return bytes;
}
