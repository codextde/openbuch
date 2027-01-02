import { networkErrorText } from "@haben/core";
import { z } from "zod";
import { ueberProxy } from "../../../ausgehender-proxy.ts";
import { jeFirma } from "../../../firmen/kontext.ts";
import { NEUE_TSE, TseError } from "./schnittstelle.ts";

/*
 * Anfragen an fiskaly SIGN DE (V2). Die Adresse steht fest und ist keine Einstellung: Eine andere würde eine andere TSE
 * bedeuten. Doku: https://developer.fiskaly.com/api/kassensichv/v2
 */

export const FISKALY_URL = "https://kassensichv-middleware.fiskaly.com/api/v2";

export interface FiskalyZugang {
  apiKey: string;
  apiSecret: string;
  adminPin: string;
  /** Nur bis der Inhaber sie notiert hat */
  puk?: string;
}

const PIN_ZURUECK = "Setze sie dort mit der PUK wieder auf die PIN, die du beim Einrichten notiert hast.";

/** Meldungen von fiskaly, die der Kassierer versteht; alle anderen zeigt die Kasse mit ihrem Kürzel */
const MELDUNGEN: Record<string, string> = {
  E_TSS_DISABLED: `Die TSE ist bei fiskaly abgeschaltet, und das lässt sich nicht zurücknehmen. ${NEUE_TSE}`,
  E_TSS_DEFECTIVE: "Die TSE ist bei fiskaly als defekt gemeldet.",
  E_TSS_NOT_INITIALIZED: "Die TSE ist bei fiskaly noch nicht fertig eingerichtet.",
  E_CERTIFICATE_EXPIRED: `Das Zertifikat der TSE ist abgelaufen. ${NEUE_TSE}`,
  E_TX_LIMIT_REACHED: "Bei fiskaly sind zu viele Vorgänge offen.",
  E_UNAUTHORIZED: "fiskaly nimmt API-Key und API-Secret nicht an.",
  E_ADMIN_LOGIN_FAILED: `fiskaly nimmt die Admin-PIN dieser TSE nicht an. ${PIN_ZURUECK}`,
  E_ADMIN_PIN_BLOCKED: `fiskaly hat die Admin-PIN dieser TSE nach zu vielen Versuchen gesperrt. ${PIN_ZURUECK}`,
  E_CLIENT_NOT_FOUND: "fiskaly kennt diese Kasse nicht.",
  E_TSS_NOT_FOUND: "fiskaly kennt diese TSE nicht.",
};

/**
 * Hier ist die TSE selbst nicht betriebsfähig. Alles andere, was fiskaly ablehnt, liegt an unserer Anfrage oder am Zugang, oder
 * es ist kein Ausfall: Ein Zertifikat läuft an einem Tag ab, der seit Jahren feststeht, und abgeschaltet hat die TSE jemand
 */
const AUSFALL = new Set(["E_TSS_DEFECTIVE", "E_TX_LIMIT_REACHED"]);

const fehlerSchema = z.object({ code: z.string().catch(""), message: z.string().catch("") });

const WARTEN_HOECHSTENS = 60_000;
/** Retry-After in Millisekunden; ohne Angabe eine halbe Sekunde */
function wartezeit(kopf: string | null): number {
  const sekunden = Number(kopf);
  return kopf && Number.isFinite(sekunden) ? Math.min(Math.max(sekunden, 0) * 1000, WARTEN_HOECHSTENS) : 500;
}

export interface FiskalyAnfrage {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  pfad: string;
  body?: unknown;
  token?: string;
  signal: AbortSignal;
}

/** fiskaly hat die Anfrage gelesen und abgelehnt */
export class FiskalyAbgelehntError extends TseError {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code = "") {
    super(message, { abgelehnt: !AUSFALL.has(code) });
    this.status = status;
    this.code = code;
  }
}

export const fiskalyAnfrage = async (anfrage: FiskalyAnfrage): Promise<unknown> => (await rohAnfrage(anfrage)).json().catch(() => undefined);

export async function rohAnfrage({ method = "GET", pfad, body, token, signal }: FiskalyAnfrage): Promise<Response> {
  const response = await fetch(`${FISKALY_URL}${pfad}`, {
    method,
    headers: {
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    // Auch wenn NODE_TLS_REJECT_UNAUTHORIZED etwas anderes sagt: An fiskaly führt nur eine geprüfte Verbindung
    tls: { rejectUnauthorized: true },
    signal,
  } as RequestInit).catch((cause: unknown) => {
    const proxy = ueberProxy(new URL(FISKALY_URL)) ? " Der Weg dorthin führt über den Proxy, der auf deinem Server eingestellt ist (HTTPS_PROXY)." : "";
    if (signal.aborted) throw new TseError(`fiskaly antwortet nicht.${proxy}`);
    throw new TseError(`fiskaly ist nicht erreichbar: ${networkErrorText(cause)}${proxy}`, { wiederholen: true, warten: 200 });
  });
  if (response.ok) return response;
  const { code, message } = fehlerSchema.catch({ code: "", message: "" }).parse(await response.json().catch(() => ({})));
  // Eine falsche PIN kostet einen von fünf Versuchen; ein neues Token hilft ihr nicht, also kein zweiter
  if (response.status === 401 && code !== "E_ADMIN_LOGIN_FAILED") throw new FiskalyAnmeldungError(MELDUNGEN.E_UNAUTHORIZED!, 401);
  // 429: zu viele Anfragen, 503: die TSE ist kurz gesperrt, weil sie gerade einen anderen Vorgang signiert
  if (response.status === 429 || response.status >= 500)
    throw new TseError(`fiskaly ist gerade überlastet (${response.status}).`, { wiederholen: true, warten: wartezeit(response.headers.get("retry-after")) });
  const grund = `fiskaly lehnt ab (${[response.status, code].filter(Boolean).join(", ")})${message ? `: ${message.slice(0, 200)}` : "."}`;
  throw new FiskalyAbgelehntError(MELDUNGEN[code] ?? grund, response.status, code);
}

/** Das Token gilt nicht mehr oder der Zugang ist falsch */
export class FiskalyAnmeldungError extends FiskalyAbgelehntError {}

const anmeldungSchema = z.object({
  access_token: z.string().min(1),
  access_token_claims: z.object({ env: z.enum(["TEST", "LIVE"]) }),
  access_token_expires_at: z.number().optional(),
});

export interface FiskalyAnmeldung {
  token: string;
  umgebung: "test" | "echt";
  /** Millisekunden seit 1970 */
  bis: number;
}

/** Zwei Minuten vor dem Ablauf ein neues Token holen, damit es nicht mitten im Verkauf endet */
const VORLAUF = 120_000;
const OHNE_ANGABE = 10 * 60_000;

export async function meldeAn({ apiKey, apiSecret }: Pick<FiskalyZugang, "apiKey" | "apiSecret">, signal: AbortSignal): Promise<FiskalyAnmeldung> {
  const antwort = anmeldungSchema.safeParse(await fiskalyAnfrage({ method: "POST", pfad: "/auth", body: { api_key: apiKey, api_secret: apiSecret }, signal }));
  if (!antwort.success) throw new TseError("fiskaly hat bei der Anmeldung etwas Unerwartetes geantwortet.");
  const { access_token, access_token_claims, access_token_expires_at } = antwort.data;
  const bis = access_token_expires_at ? access_token_expires_at * 1000 - VORLAUF : Date.now() + OHNE_ANGABE;
  return { token: access_token, umgebung: access_token_claims.env === "LIVE" ? "echt" : "test", bis };
}

/** Angemeldete Zugänge dieses Prozesses; der Schlüssel enthält das Geheimnis und verlässt ihn nicht */
const anmeldungen = jeFirma(() => new Map<string, FiskalyAnmeldung>());

export async function angemeldet(zugang: FiskalyZugang, signal: AbortSignal, neu = false): Promise<FiskalyAnmeldung> {
  const schluessel = `${zugang.apiKey}\n${zugang.apiSecret}`;
  const bekannt = anmeldungen.get(schluessel);
  if (!neu && bekannt && bekannt.bis > Date.now()) return bekannt;
  const frisch = await meldeAn(zugang, signal);
  anmeldungen.set(schluessel, frisch);
  return frisch;
}

/** Anfrage mit Token; nimmt fiskaly es nicht mehr an, einmal mit einem neuen */
export async function mitAnmeldung<T>(zugang: FiskalyZugang, signal: AbortSignal, anfrage: (token: string) => Promise<T>): Promise<T> {
  const { token } = await angemeldet(zugang, signal);
  try {
    return await anfrage(token);
  } catch (error) {
    if (!(error instanceof FiskalyAnmeldungError)) throw error;
    return anfrage((await angemeldet(zugang, signal, true)).token);
  }
}
