import { networkErrorText } from "@haben/core";
import { z } from "zod";
import { fetchWithTimeout } from "../fetch-timeout.ts";
import { backoff, parseRetryAfter, RETRY_STATUSES } from "../retry.ts";

/*
 * Anmeldung und Abrufe bei der Amazon Business API, Region Europa (https://docs.business.amazon.com/docs/ab-api-endpoints). Das
 * Refresh-Token tauscht der Client bei Login with Amazon gegen ein Zugangstoken, das eine Stunde gilt; jede Anfrage schickt es als
 * x-amz-access-token. Fehlertexte nennen nie Zugangsdaten.
 */

export const AMAZON_BUSINESS_HOST_EU = "https://eu.business-api.amazon.com";
const LWA_TOKEN_URL = "https://api.amazon.com/auth/O2/token";
const VERSUCHE = 4;
const FRIST_MS = 60_000;
/** Eine Minute Reserve, damit ein Token nicht mitten im Abruf abläuft */
const RESERVE_S = 60;

export class AmazonBusinessError extends Error {
  /** HTTP-Status; 0 ohne Antwort */
  readonly status: number;
  constructor(message: string, status: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AmazonBusinessError";
    this.status = status;
  }
}

export interface AmazonBusinessZugang {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface AmazonBusinessOptionen {
  /** Nachgebaute API in Tests */
  basis?: string | undefined;
  tokenUrl?: string | undefined;
  fetch?: typeof fetch | undefined;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const tokenSchema = z.looseObject({ access_token: z.string().min(1), expires_in: z.number().positive().nullish() });
const fehlerSchema = z.looseObject({ errors: z.array(z.looseObject({ message: z.string().nullish() })).nullish(), error_description: z.string().nullish() });

async function grund(antwort: Response): Promise<string> {
  const daten = fehlerSchema.safeParse(await antwort.json().catch(() => null));
  return daten.success ? (daten.data.errors?.[0]?.message ?? daten.data.error_description ?? "").slice(0, 200) : "";
}

const ANLASS: Record<number, string> = {
  400: "Amazon lehnt die Anfrage ab",
  401: "Amazon lehnt den Zugang ab. Prüf Client-ID, Client-Secret und Refresh-Token",
  403: "Dem Zugang fehlt die Rolle „Business Purchase Reconciliation“, oder die Freigabe ist widerrufen",
  429: "Amazon drosselt die Abrufe",
};

export function amazonBusinessHttp(zugang: AmazonBusinessZugang, optionen: AmazonBusinessOptionen = {}) {
  const { basis = AMAZON_BUSINESS_HOST_EU, tokenUrl = LWA_TOKEN_URL, now = Date.now } = optionen;
  const holen = optionen.fetch ?? globalThis.fetch.bind(globalThis);
  const warten = optionen.sleep ?? ((ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms)));
  const merker: { token: string; bis: number } = { token: "", bis: 0 };

  /** Wiederholt bei Überlast und ohne ganze Antwort; jede andere Antwort gibt er zurück, eine gelungene mit `lesen` gelesen */
  async function senden(url: string, init: RequestInit, lesen?: (antwort: Response) => Promise<ArrayBuffer>): Promise<Response> {
    // let: zählt die Versuche; jeder beginnt erst nach dem vorigen
    for (let nr = 1; ; nr++) {
      const antwort = await fetchWithTimeout(holen, url, { ...init, redirect: "manual" }, FRIST_MS, lesen).catch((cause: unknown) => {
        if (cause instanceof AmazonBusinessError) throw cause;
        return new AmazonBusinessError(`Amazon ist nicht erreichbar: ${networkErrorText(cause)}`, 0, { cause });
      });
      const fehler = antwort instanceof AmazonBusinessError;
      if (!fehler && !RETRY_STATUSES.has(antwort.status)) return antwort;
      if (nr >= VERSUCHE) {
        if (fehler) throw antwort;
        return antwort;
      }
      const pause = fehler ? null : parseRetryAfter(antwort.headers.get("retry-after"), now());
      if (!fehler) await antwort.body?.cancel();
      await warten(pause ?? backoff(nr - 1));
    }
  }

  async function ablehnen(antwort: Response): Promise<never> {
    const detail = await grund(antwort);
    const anfang = ANLASS[antwort.status] ?? `Amazon antwortet mit HTTP ${antwort.status}`;
    throw new AmazonBusinessError(detail ? `${anfang} (${detail}).` : `${anfang}.`, antwort.status);
  }

  async function token(): Promise<string> {
    if (now() < merker.bis) return merker.token;
    const { clientId, clientSecret, refreshToken } = zugang;
    const antwort = await senden(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }).toString(),
    });
    // Login with Amazon meldet ein falsches Secret oder ein widerrufenes Token mit 400
    if (antwort.status === 400 || antwort.status === 401) throw new AmazonBusinessError(`${ANLASS[401]}.`, 401);
    if (!antwort.ok) return ablehnen(antwort);
    const daten = tokenSchema.safeParse(await antwort.json().catch(() => null));
    if (!daten.success) throw new AmazonBusinessError("Unerwartete Antwort von Amazon beim Anmelden.", antwort.status);
    Object.assign(merker, { token: daten.data.access_token, bis: now() + ((daten.data.expires_in ?? 3600) - RESERVE_S) * 1000 });
    return merker.token;
  }

  async function json<T>(pfad: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const antwort = await senden(`${basis}${pfad}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-amz-access-token": await token(), accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!antwort.ok) return ablehnen(antwort);
    const daten = schema.safeParse(await antwort.json().catch(() => null));
    if (daten.success) return daten.data;
    throw new AmazonBusinessError(`Unerwartete Antwort von Amazon (${daten.error.issues[0]?.path.join(".")}).`, antwort.status);
  }

  /** Datei hinter der vorsignierten Adresse, ohne Zugangstoken: Sie liegt bei einem anderen Dienst */
  async function datei(url: string, maxBytes: number): Promise<Uint8Array> {
    const antwort = await senden(url, { method: "GET" }, async ({ body }) => {
      const teile: Uint8Array<ArrayBuffer>[] = [];
      // let: zählt beim Lesen mit
      let groesse = 0;
      for await (const teil of body ?? []) {
        groesse += teil.length;
        if (groesse > maxBytes) throw new AmazonBusinessError("Die Rechnungsdatei von Amazon ist zu groß.", 0);
        teile.push(teil);
      }
      return new Blob(teile).arrayBuffer();
    });
    if (!antwort.ok) throw new AmazonBusinessError(`Die Rechnung ließ sich nicht herunterladen (HTTP ${antwort.status}).`, antwort.status);
    return new Uint8Array(await antwort.arrayBuffer());
  }

  return { json, datei };
}
