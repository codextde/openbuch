import { networkErrorText } from "@haben/core";
import type { z } from "zod";
import { backoff, parseRetryAfter, RETRY_STATUSES } from "../retry.ts";

/* Abrufe bei einem Webshop: Wiederholung bei Überlast, keine Weiterleitungen, Antworten begrenzter Größe, Fehler ohne Zugangsdaten */

export class ShopApiError extends Error {
  /** HTTP-Status; 0 ohne Antwort */
  readonly status: number;
  constructor(message: string, status: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ShopApiError";
    this.status = status;
  }
}

export interface ShopHttpOptions {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ShopAntwort<T> {
  daten: T;
  kopf: Headers;
}

const VERSUCHE = 4;
const MAX_BYTES = 32 * 1024 * 1024;
const FRIST_MS = 60_000;

async function begrenztLesen(response: Response): Promise<string> {
  const teile: Uint8Array<ArrayBuffer>[] = [];
  // let: zählt beim Lesen mit
  let groesse = 0;
  for await (const teil of response.body ?? []) {
    groesse += teil.length;
    if (groesse > MAX_BYTES) throw new ShopApiError("Die Antwort des Shops ist zu groß.", response.status);
    teile.push(teil);
  }
  return new Blob(teile).text();
}

/** Der Grund aus der Antwort des Shops, gekürzt und ohne Markup; Zugangsdaten stehen nie darin */
function grund(text: string): string {
  try {
    const { message, errors, error_description } = JSON.parse(text) as { message?: unknown; errors?: unknown; error_description?: unknown };
    const nennt = [message, error_description, errors].find((wert) => typeof wert === "string");
    return nennt ? (nennt as string).replace(/<[^>]*>/g, "").slice(0, 200) : "";
  } catch {
    return "";
  }
}

function fehlertext(status: number, text: string): string {
  const detail = grund(text);
  const anfang =
    status === 401 || status === 403
      ? "Der Shop lehnt den Zugang ab"
      : status === 404
        ? "Unter dieser Adresse antwortet keine Schnittstelle des Shops"
        : status >= 300 && status < 400
          ? "Der Shop leitet auf eine andere Adresse weiter. Trag die Adresse ein, die danach im Browser steht"
          : `Der Shop antwortet mit HTTP ${status}`;
  return detail ? `${anfang}: ${detail}` : `${anfang}.`;
}

export function shopHttp({ fetch: holen = globalThis.fetch.bind(globalThis), now = Date.now, sleep }: ShopHttpOptions = {}) {
  const warten = sleep ?? ((ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms)));

  async function versuch(url: string, init: RequestInit): Promise<Response | ShopApiError> {
    try {
      return await holen(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(FRIST_MS) });
    } catch (cause) {
      return cause instanceof ShopApiError ? cause : new ShopApiError(`Der Shop ist nicht erreichbar: ${networkErrorText(cause)}`, 0, { cause });
    }
  }

  return async function json<T>(url: string, init: RequestInit, schema: z.ZodType<T>): Promise<ShopAntwort<T>> {
    // let: zählt die Versuche; jeder beginnt erst nach dem vorigen
    for (let nr = 1; ; nr++) {
      const antwort = await versuch(url, init);
      const fehler = antwort instanceof ShopApiError ? antwort : null;
      if (!(antwort instanceof ShopApiError)) {
        const text = await begrenztLesen(antwort);
        if (antwort.ok) return { daten: lesen(text, schema, antwort.status), kopf: antwort.headers };
        if (!RETRY_STATUSES.has(antwort.status) || nr >= VERSUCHE) throw new ShopApiError(fehlertext(antwort.status, text), antwort.status);
        await warten(parseRetryAfter(antwort.headers.get("retry-after"), now()) ?? backoff(nr - 1));
      } else {
        if (nr >= VERSUCHE) throw fehler;
        await warten(backoff(nr - 1));
      }
    }
  };
}

function lesen<T>(text: string, schema: z.ZodType<T>, status: number): T {
  const daten = ((): unknown => {
    try {
      return JSON.parse(text);
    } catch (cause) {
      throw new ShopApiError("Unter dieser Adresse antwortet eine Webseite, keine Schnittstelle des Shops.", status, { cause });
    }
  })();
  const geprueft = schema.safeParse(daten);
  if (geprueft.success) return geprueft.data;
  const [problem] = geprueft.error.issues;
  throw new ShopApiError(`Unerwartete Antwort des Shops (${problem?.path.join(".")}: ${problem?.message}).`, status);
}
