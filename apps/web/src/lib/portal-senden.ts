import { portalPfad } from "./kundenportal.ts";
import type { PortalTexte } from "./portal-texte.ts";

export type PortalFehler = keyof PortalTexte["fehler"] | "abgelaufen";
export type PortalAntwort<T> = { ok: true; daten: T } | { ok: false; fehler: PortalFehler };

const BEKANNT: Record<PortalFehler, true> = {
  falsch: true,
  zu_viele: true,
  veraltet: true,
  zugang: true,
  nur_lesen: true,
  eingabe: true,
  abgelehnt: true,
  netz: true,
  abgelaufen: true,
};

/** Schickt eine Anfrage an die Schnittstelle des Links; Fehler kommen als Schlüssel für die Texte der Seite zurück */
export async function portalSenden<T>(token: string, teil: string, daten: object, signal?: AbortSignal): Promise<PortalAntwort<T>> {
  try {
    const response = await fetch(portalPfad(token, teil), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(daten),
      ...(signal ? { signal } : {}),
    });
    const body = (await response.json()) as T & { fehler?: string };
    if (response.ok) return { ok: true, daten: body };
    return { ok: false, fehler: body.fehler && Object.hasOwn(BEKANNT, body.fehler) ? (body.fehler as PortalFehler) : "abgelehnt" };
  } catch {
    return { ok: false, fehler: "netz" };
  }
}
