import type { PageText } from "@speicherstadt/pdf";
import { env } from "../../../env.ts";
import { seiteAusTsv } from "./tsv.ts";

/* Der Dienst zur Texterkennung im eigenen Container (deploy/texterkennung). Ohne TEXTERKENNUNG_URL gibt es ihn nicht. */

/** Länger als die Grenze des Dienstes je Seite, damit er selbst antwortet */
const SEITE_MS = 130_000;
const GESUND_MS = 5_000;
const ANTWORT_HOECHSTENS = 20 * 1024 * 1024;

const adresse = (pfad: string) => new URL(pfad, env().TEXTERKENNUNG_URL);

export const erkenntText = (): boolean => Boolean(env().TEXTERKENNUNG_URL);

export const dienstBereit = (): Promise<boolean> =>
  fetch(adresse("/gesund"), { signal: AbortSignal.timeout(GESUND_MS), redirect: "error" }).then(
    (antwort) => antwort.ok,
    () => false,
  );

/** Der Dienst ist weg oder ausgelastet und hat die Seite nicht gelesen: Über den Beleg sagt das nichts */
export class DienstNichtBereit extends Error {}

/** Wörter eines Seitenbilds (JPEG oder PNG) mit ihrer Lage in Pixeln */
export async function bildErkennen(bild: Uint8Array): Promise<PageText> {
  const nichtBereit = () => Promise.reject(new DienstNichtBereit("Texterkennung: Der Dienst ist nicht bereit"));
  // Auch die Zeit läuft nur ab, wenn die Seite dort wartete: Fürs Lesen hat der Dienst eine eigene, kürzere Grenze
  const antwort = await fetch(adresse("/seite"), {
    method: "POST",
    body: new Uint8Array(bild),
    signal: AbortSignal.timeout(SEITE_MS),
    redirect: "error",
  }).catch(nichtBereit);
  if (antwort.status === 503) return nichtBereit();
  if (!antwort.ok) throw new Error(`Texterkennung: Antwort ${antwort.status}`);
  const tabelle = await antwort.arrayBuffer().catch(nichtBereit);
  if (tabelle.byteLength > ANTWORT_HOECHSTENS) throw new Error("Texterkennung: Antwort zu groß");
  return seiteAusTsv(new TextDecoder().decode(tabelle));
}
