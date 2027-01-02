import { networkErrorText } from "@haben/core";
import { KarteAbgelehntError, KarteUnklarError } from "./schnittstelle.ts";

/* Eine Anfrage an SumUp oder Stripe. Den Schlüssel nennt keine Meldung */

const ZEITGRENZE = 10_000;

export interface Kartenanfrage {
  anbieter: string;
  url: string;
  schluessel: string;
  kopf?: Record<string, string>;
  method?: "GET" | "POST";
  body?: string;
  /** Liest aus der Fehlerantwort Kürzel und Text */
  grund: (antwort: unknown) => { code: string; text: string };
}

export async function kartenAnfrage({ anbieter, url, schluessel, kopf, method = "GET", body, grund }: Kartenanfrage): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { accept: "application/json", authorization: `Bearer ${schluessel}`, ...kopf },
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    signal: AbortSignal.timeout(ZEITGRENZE),
  }).catch((cause: unknown) => {
    throw new KarteUnklarError(`${anbieter} ist nicht erreichbar: ${networkErrorText(cause)}`);
  });
  const antwort: unknown = await response.json().catch(() => null);
  if (response.ok) return antwort;
  // Bei 429 hat der Anbieter nichts ausgeführt, bei einem Serverfehler weiß man es nicht
  if (response.status >= 500) throw new KarteUnklarError(`${anbieter} antwortet mit einem Fehler (${response.status}).`);
  if (response.status === 401 || response.status === 403)
    throw new KarteAbgelehntError(`${anbieter} nimmt den Schlüssel nicht an oder er hat zu wenig Rechte.`, response.status);
  const { code, text } = grund(antwort);
  throw new KarteAbgelehntError(
    `${anbieter} lehnt ab (${[response.status, code].filter(Boolean).join(", ")})${text ? `: ${text.slice(0, 200)}` : "."}`,
    response.status,
  );
}
