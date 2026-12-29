import { networkErrorText } from "@haben/core";
import type { z } from "zod";
import { backoff, parseRetryAfter, RETRY_STATUSES } from "../retry.ts";

/* Lesende Abfragen bei Mollie, SumUp und GoCardless: Zugang als Bearer, Wiederholung bei 429, 502 bis 504 und Netzfehlern */

/** Fehler beim Zugriff auf die Schnittstelle eines Anbieters */
export class PspApiError extends Error {
  /** HTTP-Status; 0 bei Netzwerkfehlern */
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
  /** Für Tests; Standard setTimeout */
  sleep?: (ms: number) => Promise<void>;
}

/** GET mit festem Schema; `grund` liest die Meldung aus der Fehlerantwort des Anbieters */
export type PspAbfrage = <T>(pfad: string, schema: z.ZodType<T>) => Promise<T>;

const VERSUCHE = 4;
const FRIST_MS = 30_000;

export function pspAbfrage(
  { zugang, baseUrl, fetch: eigenes, sleep = (ms) => new Promise((weiter) => setTimeout(weiter, ms)) }: PspOptionen,
  { name, basis, headers = {}, grund }: { name: string; basis: string; headers?: Record<string, string>; grund: (antwort: unknown) => string | undefined },
): PspAbfrage {
  const url = (baseUrl ?? basis).replace(/\/+$/, "");
  const holen = eigenes ?? globalThis.fetch.bind(globalThis);
  const versuch = async (pfad: string, nummer: number): Promise<{ antwort: Response } | { fehler: PspApiError; warten: number | null }> => {
    const kopf = { authorization: `Bearer ${zugang}`, accept: "application/json", ...headers };
    try {
      // Keine Weiterleitung: Sie nähme den Zugang mit
      const antwort = await holen(`${url}${pfad}`, { headers: kopf, redirect: "error", signal: AbortSignal.timeout(FRIST_MS) });
      if (antwort.ok) return { antwort };
      const text = grund(await antwort.json().catch(() => null))?.replaceAll(zugang, "…");
      const vorne =
        antwort.status === 401 || antwort.status === 403 ? "Zugriff abgelehnt" : antwort.status === 429 ? "Zu viele Abrufe" : `HTTP ${antwort.status}`;
      const warten = RETRY_STATUSES.has(antwort.status) ? (parseRetryAfter(antwort.headers.get("retry-after"), Date.now()) ?? backoff(nummer)) : null;
      return { fehler: new PspApiError(text ? `${vorne}: ${text.slice(0, 300)}` : vorne, antwort.status), warten };
    } catch (cause) {
      return { fehler: new PspApiError(`${name} nicht erreichbar: ${networkErrorText(cause)}`, 0), warten: backoff(nummer) };
    }
  };
  const antwortAuf = async (pfad: string, nummer = 0): Promise<Response> => {
    const ergebnis = await versuch(pfad, nummer);
    if ("antwort" in ergebnis) return ergebnis.antwort;
    if (ergebnis.warten === null || nummer + 1 >= VERSUCHE) throw ergebnis.fehler;
    await sleep(ergebnis.warten);
    return antwortAuf(pfad, nummer + 1);
  };
  return async (pfad, schema) => {
    const antwort = await antwortAuf(pfad);
    const gelesen = schema.safeParse(await antwort.json().catch(() => null));
    if (!gelesen.success) throw new PspApiError(`${name} antwortet anders als erwartet.`, antwort.status);
    return gelesen.data;
  };
}
