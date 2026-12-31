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
  /** Zählt mit, was ein Client liest; er setzt es je Seite zurück */
  menge?: { bytes: number };
}

export interface ShopAntwort<T> {
  daten: T;
  kopf: Headers;
}

const VERSUCHE = 4;
const MAX_BYTES = 32 * 1024 * 1024;
/** Alle Antworten zusammen, aus denen ein Client eine Seite macht: So viel liegt höchstens auf einmal im Speicher */
const MAX_MENGE = 200 * 1024 * 1024;
const FRIST_MS = 60_000;
/** Alle Anfragen eines Abrufs zusammen: Ein Shop, der jede erst nach einer Minute beantwortet, hielte sonst die übrigen Aufträge auf */
const GESAMT_MS = 15 * 60_000;
/** Schutz vor einer endlosen Liste, je Abfrage mit mehreren Seiten */
export const MAX_SEITEN = 200;

/** Die Marke der nächsten Seite rückt nicht weiter, oder es kommt immer noch eine */
export const endlos = (): ShopApiError => new ShopApiError("Der Shop schickt immer wieder dieselben Daten. OpenBuch hat den Abruf abgebrochen.", 200);

async function begrenztLesen(response: Response, menge: { bytes: number }): Promise<string> {
  const teile: Uint8Array<ArrayBuffer>[] = [];
  // let: zählt beim Lesen mit
  let groesse = 0;
  for await (const teil of response.body ?? []) {
    groesse += teil.length;
    menge.bytes += teil.length;
    if (groesse > MAX_BYTES) throw new ShopApiError("Die Antwort des Shops ist zu groß.", response.status);
    if (menge.bytes > MAX_MENGE)
      throw new ShopApiError("Der Shop schickt mehr als 200 MB auf einmal. OpenBuch hat den Abruf abgebrochen, damit der Server weiterläuft.", response.status);
    teile.push(teil);
  }
  return new Blob(teile).text();
}

/** Erster Fehler einer Liste nach JSON:API, wie Shopware sie schickt; fehlende Rechte nennt es als JSON im Text */
function ausListe(errors: unknown): string | undefined {
  const [erster] = Array.isArray(errors) ? (errors as { title?: unknown; detail?: unknown }[]) : [];
  const text = [erster?.detail, erster?.title].find((wert) => typeof wert === "string" && wert !== "") as string | undefined;
  const rechte = text?.includes("missingPrivileges") ? [...text.matchAll(/"([a-z_]+:[a-z]+)"/g)].map((treffer) => treffer[1]) : [];
  return rechte.length > 0 ? `Es fehlen die Rechte ${rechte.join(", ")}.` : text;
}

/** Der Grund aus der Antwort des Shops, gekürzt und ohne Markup; Zugangsdaten stehen nie darin */
function grund(text: string): string {
  try {
    const { message, errors, error_description } = JSON.parse(text) as { message?: unknown; errors?: unknown; error_description?: unknown };
    const nennt = [message, error_description, errors, ausListe(errors)].find((wert) => typeof wert === "string");
    // Erst kürzen: Über einem langen Text voller „<“ liefe der Ausdruck Minuten
    return nennt
      ? (nennt as string)
          .slice(0, 1000)
          .replace(/<[^<>]*>/g, "")
          .slice(0, 300)
      : "";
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
          : status === 429
            ? "Der Shop nimmt gerade keine Anfragen mehr an. OpenBuch macht beim nächsten Abgleich weiter"
            : `Der Shop antwortet mit HTTP ${status}`;
  return detail ? `${anfang}: ${detail}` : `${anfang}.`;
}

/** Länger wartet ein Abruf nicht: ePages begrenzt je Stunde, bis dahin hielte er die übrigen Aufträge auf */
const MAX_WARTEN_MS = 5 * 60_000;

/** So lange soll der Abruf laut Shop warten; ePages nennt statt `Retry-After` den Zeitpunkt, ab dem es wieder geht */
function wartezeit(kopf: Headers, now: number): number | null {
  const sekunden = parseRetryAfter(kopf.get("retry-after"), now);
  if (sekunden !== null) return sekunden;
  const zeitpunkt = kopf.get("x-ratelimit-reset") ?? kopf.get("x-rate-limit-reset") ?? "";
  // Andere Server nennen dort Sekunden: Aus „60“ würde das Jahr 1960
  const ab = /^\d{4}-\d{2}-\d{2}T/.test(zeitpunkt.trim()) ? Date.parse(zeitpunkt) : Number.NaN;
  return Number.isNaN(ab) ? null : Math.max(ab - now, 0);
}

export function shopHttp({ fetch: holen = globalThis.fetch.bind(globalThis), now = Date.now, sleep, menge }: ShopHttpOptions = {}) {
  const warten = sleep ?? ((ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms)));
  const ende = now() + GESAMT_MS;

  /** Samt Inhalt: Auch mitten in der Antwort kann die Verbindung abbrechen. Bei einem Fehlerstatus zählt der Status, auch ohne Text */
  async function versuch(url: string, init: RequestInit): Promise<{ antwort: Response; text: string } | ShopApiError> {
    const rest = ende - now();
    if (rest <= 0) throw new ShopApiError("Der Shop antwortet zu langsam. OpenBuch versucht es später noch einmal.", 0);
    try {
      const antwort = await holen(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(Math.min(FRIST_MS, rest)) });
      const text = await begrenztLesen(antwort, menge ?? { bytes: 0 }).catch((cause: unknown) => {
        if (antwort.ok || cause instanceof ShopApiError) throw cause;
        return "";
      });
      return { antwort, text };
    } catch (cause) {
      if (cause instanceof ShopApiError) throw cause;
      return new ShopApiError(`Der Shop ist nicht erreichbar: ${networkErrorText(cause)}`, 0, { cause });
    }
  }

  return async function json<T>(url: string, init: RequestInit, schema: z.ZodType<T>): Promise<ShopAntwort<T>> {
    // let: zählt die Versuche; jeder beginnt erst nach dem vorigen
    for (let nr = 1; ; nr++) {
      const ergebnis = await versuch(url, init);
      if (!(ergebnis instanceof ShopApiError)) {
        const { antwort, text } = ergebnis;
        if (antwort.ok) return { daten: lesen(text, schema, antwort.status), kopf: antwort.headers };
        const pause = wartezeit(antwort.headers, now()) ?? backoff(nr - 1);
        if (!RETRY_STATUSES.has(antwort.status) || nr >= VERSUCHE || pause > MAX_WARTEN_MS)
          throw new ShopApiError(fehlertext(antwort.status, text), antwort.status);
        await warten(pause);
      } else {
        if (nr >= VERSUCHE) throw ergebnis;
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
