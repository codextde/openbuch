import type { z } from "zod";
import { fetchWithTimeout, isTimeout, noAnswerText, REQUEST_TIMEOUT_MS } from "../fetch-timeout.ts";
import { backoff, parseRetryAfter, RETRY_STATUSES } from "../retry.ts";

/* Lesende Abfragen bei Mollie, SumUp, GoCardless und anderen: Zugang als Bearer, wenn `headers` nichts anderes sagt, Wiederholung bei 429, 502 bis 504 und Netzfehlern */

/** Fehler beim Zugriff auf die Schnittstelle eines Anbieters */
export class PspApiError extends Error {
  /** HTTP-Status; 0, wenn keiner vorliegt (Netzwerkfehler, Zeitgrenze) */
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "PspApiError";
    this.status = status;
  }
}

export interface PspOptionen {
  zugang: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Für Dateien, deren Adresse der Anbieter nennt: prüft, dass sie nicht ins eigene Netz zeigt; Standard ist `fetch` */
  dateiFetch?: (adresse: string, init?: RequestInit) => Promise<Response>;
  /** Für Tests; Standard setTimeout */
  sleep?: (ms: number) => Promise<void>;
  /** Für Tests kürzer; Standard `REQUEST_TIMEOUT_MS` */
  timeoutMs?: number;
}

/** GET mit festem Schema, mit `suche` ein POST mit Suchfiltern; `grund` liest die Meldung aus der Fehlerantwort des Anbieters */
export type PspAbfrage = <T>(pfad: string, schema: z.ZodType<T>, suche?: object) => Promise<T>;

const VERSUCHE = 4;

/** PostgreSQL speichert kein NUL-Zeichen: Eines im Text einer Zahlung hielte sonst jeden Abruf auf */
const ohneNul = (_key: string, wert: unknown) => (typeof wert === "string" ? wert.replaceAll("\0", "") : wert);
const lies = async (antwort: Response): Promise<unknown> => {
  try {
    return JSON.parse(await antwort.text(), ohneNul);
  } catch {
    return null;
  }
};

export function pspAbfrage(
  { zugang, baseUrl, fetch: eigenes, sleep = (ms) => new Promise((weiter) => setTimeout(weiter, ms)), timeoutMs = REQUEST_TIMEOUT_MS }: PspOptionen,
  { name, basis, headers = {}, grund }: { name: string; basis: string; headers?: Record<string, string>; grund: (antwort: unknown) => string | undefined },
): PspAbfrage {
  const url = (baseUrl ?? basis).replace(/\/+$/, "");
  const holen = eigenes ?? globalThis.fetch.bind(globalThis);
  const kopf = { authorization: `Bearer ${zugang}`, accept: "application/json", ...headers };
  const ohneZugang = (text: string) => [zugang, kopf.authorization.split(" ").at(-1)!].reduce((t, geheim) => t.replaceAll(geheim, "…"), text);
  const versuch = async (
    pfad: string,
    suche: object | undefined,
    nummer: number,
  ): Promise<{ antwort: Response } | { fehler: PspApiError; warten: number | null }> => {
    const anfrage = suche ? { method: "POST", headers: { ...kopf, "content-type": "application/json" }, body: JSON.stringify(suche) } : { headers: kopf };
    try {
      // Keine Weiterleitung: Sie nähme den Zugang mit
      const antwort = await fetchWithTimeout(holen, `${url}${pfad}`, { ...anfrage, redirect: "error" }, timeoutMs);
      if (antwort.ok) return { antwort };
      const text = ohneZugang(grund(await lies(antwort)) ?? "");
      const vorne =
        antwort.status === 401 || antwort.status === 403 ? "Zugriff abgelehnt" : antwort.status === 429 ? "Zu viele Abrufe" : `HTTP ${antwort.status}`;
      const warten = RETRY_STATUSES.has(antwort.status) ? (parseRetryAfter(antwort.headers.get("retry-after"), Date.now()) ?? backoff(nummer)) : null;
      return { fehler: new PspApiError(text ? `${vorne}: ${text.slice(0, 300)}` : vorne, antwort.status), warten };
    } catch (cause) {
      return { fehler: new PspApiError(noAnswerText(name, cause), 0), warten: isTimeout(cause) ? null : backoff(nummer) };
    }
  };
  const antwortAuf = async (pfad: string, suche?: object, nummer = 0): Promise<Response> => {
    const ergebnis = await versuch(pfad, suche, nummer);
    if ("antwort" in ergebnis) return ergebnis.antwort;
    if (ergebnis.warten === null || nummer + 1 >= VERSUCHE) throw ergebnis.fehler;
    await sleep(ergebnis.warten);
    return antwortAuf(pfad, suche, nummer + 1);
  };
  return async (pfad, schema, suche) => {
    const antwort = await antwortAuf(pfad, suche);
    const gelesen = schema.safeParse(await lies(antwort));
    if (!gelesen.success) throw new PspApiError(`${name} antwortet anders als erwartet.`, antwort.status);
    return gelesen.data;
  };
}
