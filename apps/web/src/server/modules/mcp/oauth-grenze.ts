import { rateLimitKey } from "@speicherstadt/auth-security/ip";
import { clientIp } from "../../client-ip.ts";
import { jeFirma } from "../../firmen/kontext.ts";

/* Rate-Limit je Adresse und Lesen des Bodys an den OAuth-Endpunkten; sie sind ohne Anmeldung erreichbar */

const hits = jeFirma(() => new Map<string, number[]>());
/** Ab so vielen Adressen fallen die weg, deren Fenster vorbei ist */
const ADRESSEN_MAX = 5_000;
const LAENGSTES_FENSTER_MS = 3_600_000;

/**
 * Gleitendes Fenster im Speicher je Client-Adresse (client-ip.ts), IPv6 je /64 wie bei Better Auth. Abgelehnte Anfragen zählen
 * nicht mit, sonst wüchse der Speicher mit jeder von ihnen.
 */
export function limited(request: Request, endpoint: string, max: number, windowMs: number, now = Date.now()): boolean {
  const ip = rateLimitKey(clientIp(request) ?? "") ?? "unbekannt";
  const key = `${endpoint}:${ip}`;
  const recent = (hits.get(key) ?? []).filter((at) => at > now - windowMs);
  const zuViele = recent.length >= max;
  if (!zuViele) recent.push(now);
  if (hits.size >= ADRESSEN_MAX) for (const [alt, zeiten] of hits) if ((zeiten.at(-1) ?? 0) <= now - LAENGSTES_FENSTER_MS) hits.delete(alt);
  hits.set(key, recent);
  return zuViele;
}

/** Gemerkte Zeitpunkte aller Adressen */
export const limitGroesseForTests = () => [...hits.values()].reduce((summe, zeiten) => summe + zeiten.length, 0);

export const resetLimitForTests = () => hits.clear();

export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** Body als Formular (RFC 6749), JSON wird ebenfalls angenommen */
export const formular = (request: Request, text: string) =>
  (request.headers.get("content-type") ?? "").includes("application/json")
    ? new URLSearchParams((parseJson(text) ?? {}) as Record<string, string>)
    : new URLSearchParams(text);
