import { networkErrorText } from "@haben/core";
import { UserError } from "../../errors.ts";

/* Anfragen an die Zahlungsdienstleister: mit Zeitgrenze, ohne Weiterleitungen und ohne den Zugang in einer Meldung */

const ZEITGRENZE_MS = 15_000;

/** Fehler beim Anbieter; `status` 0 heißt nicht erreichbar */
export class AnbieterError extends UserError {
  readonly status: number;
  constructor(message: string, status: number, options: { felder?: readonly string[] } = {}) {
    super(message, options);
    this.status = status;
  }
}

export interface Anfrage {
  name: string;
  url: string;
  method?: "GET" | "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  /** Werte, die in keiner Meldung stehen dürfen */
  geheim: readonly string[];
  /** Meldung aus der Fehlerantwort des Anbieters */
  grund: (body: unknown) => string | undefined;
}

export async function anbieterAnfrage({ name, url, method = "GET", headers = {}, body, geheim, grund }: Anfrage): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { accept: "application/json", ...headers },
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    signal: AbortSignal.timeout(ZEITGRENZE_MS),
  }).catch((cause: unknown) => {
    throw new AnbieterError(`${name} ist nicht erreichbar: ${networkErrorText(cause)}`, 0);
  });
  const text = await response.text().catch(() => "");
  const daten = alsJson(text);
  if (response.ok) return daten;
  const detail = geheim.reduce((meldung, wert) => meldung.replaceAll(wert, "…"), grund(daten) ?? "").slice(0, 300);
  throw new AnbieterError(`${name} lehnt ab (${response.status})${detail ? `: ${detail}` : "."}`, response.status);
}

function alsJson(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
