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

/** Wörter eines Seitenbilds (JPEG oder PNG) mit ihrer Lage in Pixeln */
export async function bildErkennen(bild: Uint8Array): Promise<PageText> {
  const antwort = await fetch(adresse("/seite"), {
    method: "POST",
    body: new Uint8Array(bild),
    signal: AbortSignal.timeout(SEITE_MS),
    redirect: "error",
  });
  if (!antwort.ok) throw new Error(`Texterkennung: Antwort ${antwort.status}`);
  const tabelle = await antwort.arrayBuffer();
  if (tabelle.byteLength > ANTWORT_HOECHSTENS) throw new Error("Texterkennung: Antwort zu groß");
  return seiteAusTsv(new TextDecoder().decode(tabelle));
}
