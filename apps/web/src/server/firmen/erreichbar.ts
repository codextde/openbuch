import { type Firma, inFirma } from "./kontext.ts";

/*
 * Mehrere Firmen auf einer Seite, etwa im Umschalter: Antwortet die Datenbank einer Firma nicht, fehlt nur deren Antwort. Damit nicht
 * jede Seite der übrigen auf sie wartet, fragt nach einer Störung eine halbe Minute lang niemand mehr nach.
 */

export const GESTOERT = "gestoert";

const FRIST_MS = 4000;
const PAUSE_MS = 30_000;
/** Nummer der Firma und bis wann sie als gestört gilt */
const gestoert = new Map<number, number>();

export async function wennErreichbar<T>(firma: Firma, work: () => Promise<T>): Promise<T | typeof GESTOERT> {
  if ((gestoert.get(firma.nr) ?? 0) > Date.now()) return GESTOERT;
  const ende = new AbortController();
  try {
    return await Promise.race([inFirma(firma, work), keineAntwort(ende.signal)]);
  } catch (error) {
    gestoert.set(firma.nr, Date.now() + PAUSE_MS);
    console.error(`Datenbank der Firma ${firma.nr}:`, error);
    return GESTOERT;
  } finally {
    ende.abort();
  }
}

const keineAntwort = (signal: AbortSignal): Promise<never> =>
  new Promise((_, ablehnen) => {
    const uhr = setTimeout(() => ablehnen(new Error(`keine Antwort nach ${FRIST_MS} ms`)), FRIST_MS);
    signal.addEventListener("abort", () => clearTimeout(uhr));
  });
