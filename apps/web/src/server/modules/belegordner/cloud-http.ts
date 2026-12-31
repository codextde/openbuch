import { setTimeout as warten } from "node:timers/promises";
import { networkErrorText } from "@haben/core";
import { z } from "zod";
import { ausgehend } from "../../ausgehend.ts";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { begrenzt, OrdnerError } from "./quelle.ts";

/*
 * Anfragen an OneDrive, Google Drive und Dropbox: mit Zugriffstoken, einmal neu angemeldet bei 401, langsamer, wenn der Anbieter bremst,
 * und mit einem Grund, den der Inhaber versteht. Alle gehen durch ausgehend.ts und folgen keiner Weiterleitung von selbst.
 */

const FRIST_MS = 60_000;
/** Alle Anfragen eines Laufs zusammen; was offen bleibt, holt der nächste */
const GESAMT_MS = 10 * 60_000;
/** Verlangt der Anbieter eine längere Pause, macht der nächste Lauf weiter */
const MAX_PAUSE_MS = 60_000;
const VERSUCHE = 5;
const MAX_LISTE = 16 * 1024 * 1024;

export interface CloudZugang {
  /** Wie ihn der Inhaber kennt, etwa „OneDrive“ */
  name: string;
  /** Beginn der Adressen seiner Schnittstelle */
  basis: string;
  /** Zugriffstoken; `abgelehnt` nimmt der Anbieter nicht mehr an */
  token: (abgelehnt?: string) => Promise<string>;
  /** Kürzel oder Meldung des Anbieters → was zu tun ist */
  gruende: readonly (readonly [RegExp, string])[];
}

export interface CloudAnfrage {
  method?: string;
  headers?: Record<string, string>;
  /** Geht als JSON hinaus */
  json?: unknown;
  /** Antworten, die kein Fehler sind */
  erlaubt?: readonly number[];
}

const STATUS: Record<number, string> = {
  401: "nimmt die Anmeldung nicht an. Melde dich neu an.",
  403: "erlaubt diesem Konto den Zugriff nicht.",
  404: "findet den Ordner oder die Datei nicht mehr.",
  423: "hat die Datei gerade gesperrt.",
  507: "hat keinen Platz mehr.",
};

/** Google: errors[].reason, Microsoft: code, Dropbox: error_summary */
const fehlerSchema = z.object({
  error_summary: z.string().catch(""),
  error: z
    .object({
      code: z.union([z.string(), z.number()]).catch(""),
      status: z.string().catch(""),
      message: z.string().catch(""),
      errors: z.array(z.object({ reason: z.string().catch("") })).catch([]),
    })
    .catch({ code: "", status: "", message: "", errors: [] }),
});

async function fehlertext(response: Response): Promise<string> {
  const text = await begrenzt(response, 64 * 1024).then(
    (bytes) => new TextDecoder().decode(bytes),
    () => "",
  );
  try {
    const { error_summary, error } = fehlerSchema.parse(JSON.parse(text));
    return [error_summary, ...error.errors.map((e) => e.reason), error.code, error.status, error.message].join(" ");
  } catch {
    return "";
  }
}

/** Google bremst auch mit 403 und nennt dann keine Pause */
function pause(response: Response, text: string, versuch: number): number | null {
  const gebremst = [429, 503].includes(response.status) || (response.status === 403 && /\b(userR|r)ateLimitExceeded\b/.test(text));
  if (!gebremst) return null;
  const verlangt = Number(response.headers.get("retry-after") ?? Number.NaN);
  return Number.isFinite(verlangt) ? verlangt * 1000 : 1000 * 2 ** (versuch - 1);
}

export type CloudHttp = ReturnType<typeof cloudHttp>;

export function cloudHttp({ name, basis, token, gruende }: CloudZugang) {
  const ende = Date.now() + GESAMT_MS;

  async function senden(url: string, init: RequestInit): Promise<Response> {
    if (Date.now() >= ende) throw new OrdnerError(`${name} antwortet zu langsam. OpenBuch macht beim nächsten Mal weiter.`);
    return ausgehend(url, { ...init, signal: AbortSignal.timeout(FRIST_MS) }).catch((error: unknown) => {
      throw new OrdnerError(`${name} ist nicht erreichbar: ${networkErrorText(error)}`, { cause: error });
    });
  }

  /** `url` beginnt mit der Basis: Das Token geht an keinen anderen Server */
  async function anfrage(url: string, { method = "GET", headers = {}, json, erlaubt = [] }: CloudAnfrage = {}): Promise<Response> {
    const fest = { "user-agent": "OpenBuch", ...(json === undefined ? {} : { "content-type": "application/json" }), ...headers };
    const body = json === undefined ? {} : { body: JSON.stringify(json) };
    // let: Zugriffstoken, höchstens einmal erneuert
    let zugriff = await token();
    // let: ob es schon erneuert ist
    let erneuert = false;
    // let: zählt, wie oft der Anbieter gebremst hat
    for (let versuch = 1; ; ) {
      const response = await senden(url, { method, headers: { ...fest, authorization: `Bearer ${zugriff}` }, ...body });
      if (response.ok || erlaubt.includes(response.status)) return response;
      const text = await fehlertext(response);
      const bekannt = gruende.find(([muster]) => muster.test(text))?.[1];
      if (response.status === 401 && !bekannt && !erneuert) {
        zugriff = await token(zugriff);
        erneuert = true;
        continue;
      }
      const ms = pause(response, text, versuch);
      if (ms === null) throw new OrdnerError(bekannt ?? `${name} ${STATUS[response.status] ?? `antwortet mit HTTP ${response.status}.`}`);
      if (++versuch > VERSUCHE || ms > MAX_PAUSE_MS || Date.now() + ms >= ende)
        throw new OrdnerError(`${name} bremst OpenBuch gerade, weil zu viele Anfragen kamen. OpenBuch macht beim nächsten Mal weiter.`);
      await warten(ms);
    }
  }

  return {
    basis,
    anfrage,
    async lesen<T>(schema: z.ZodType<T>, url: string, init?: CloudAnfrage): Promise<{ daten: T; response: Response }> {
      const response = await anfrage(url, init);
      const text = new TextDecoder().decode(await begrenzt(response, MAX_LISTE));
      try {
        return { daten: schema.parse(JSON.parse(text)), response };
      } catch (error) {
        throw new OrdnerError(`Die Antwort von ${name} ist nicht lesbar.`, { cause: error });
      }
    },
    /** Inhalt einer Datei; eine Weiterleitung zum Speicher des Anbieters geht einmal, ohne Token und wieder durch die Prüfung der Adresse */
    async datei(url: string, init: CloudAnfrage = {}): Promise<Uint8Array> {
      const response = await anfrage(url, { ...init, erlaubt: [302] });
      if (response.status !== 302) return begrenzt(response, MAX_DOCUMENT_SIZE);
      await response.body?.cancel();
      const ort = response.headers.get("location") ?? "";
      if (!URL.canParse(ort) || new URL(ort).protocol !== new URL(basis).protocol) throw new OrdnerError(`${name} nennt keine Adresse für die Datei.`);
      const speicher = await senden(ort, { headers: { "user-agent": "OpenBuch" } });
      if (!speicher.ok) throw new OrdnerError(`${name} gibt die Datei gerade nicht heraus (HTTP ${speicher.status}).`);
      return begrenzt(speicher, MAX_DOCUMENT_SIZE);
    },
  };
}

/** Ein Ordner zum Auswählen */
export interface CloudOrdner {
  id: string;
  name: string;
}

export const nachName = <T extends { name: string }>(eintraege: readonly T[]): T[] => eintraege.toSorted((a, b) => a.name.localeCompare(b.name, "de"));

/** Den Unterordner sucht oder legt OpenBuch einmal je Lauf an, nicht für jede Datei */
export function einmal<T>(tun: () => Promise<T>): () => Promise<T> {
  // let: das Ergebnis, sobald jemand fragt
  let ergebnis: Promise<T> | null = null;
  return () => {
    ergebnis ??= tun();
    return ergebnis;
  };
}

const MAX_SEITEN = 200;

/** Alle Seiten einer Liste; `weiter` ist, was der Anbieter für die nächste nennt */
export async function alleSeiten<T>(seite: (weiter: string | null) => Promise<{ eintraege: T[]; weiter: string | null }>): Promise<T[]> {
  const gesammelt: T[] = [];
  // let: Zeiger auf die nächste Seite
  let weiter: string | null = null;
  // let: zählt, damit eine Liste ohne Ende den Lauf nicht festhält
  for (let nr = 1; nr <= MAX_SEITEN; nr++) {
    const ergebnis: { eintraege: T[]; weiter: string | null } = await seite(weiter);
    gesammelt.push(...ergebnis.eintraege);
    if (ergebnis.weiter === null) return gesammelt;
    weiter = ergebnis.weiter;
  }
  throw new OrdnerError("In diesem Ordner liegen zu viele Dateien. Räum ihn auf oder nimm einen eigenen Ordner für Belege.");
}
