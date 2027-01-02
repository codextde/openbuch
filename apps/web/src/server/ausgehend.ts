import { blockedHost } from "./oeffentliche-adresse.ts";
import { fetchAnZiel, GesperrtesZiel, zielAufloesen } from "./ziel.ts";

/*
 * Anfragen an Adressen, die ein Inhaber selbst einträgt (Webshop, WebDAV), und an Dienste, deren Client ein `fetch` erwartet
 * (@haben/import). Was gesperrt ist, der ausgehende Proxy und die geprüfte Adresse stehen für alle Ziele in ziel.ts.
 */

const FRIST_MS = 60_000;

/** Wie `fetch`, nur an geprüfte Adressen und ohne Weiterleitungen zu folgen; ohne `eigenesNetz` nur an öffentliche */
export const ausgehend = (url: string | URL, init: RequestInit = {}, eigenesNetz = true): Promise<Response> =>
  fetchAnZiel(
    String(url),
    { ...init, headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? AbortSignal.timeout(FRIST_MS) },
    eigenesNetz,
  );

/** Lädt eine Datei von der Adresse, die ein Anbieter nennt; die führt nie ins eigene Netz */
export const dateiVomAnbieter = (adresse: string, init?: RequestInit): Promise<Response> =>
  ausgehend(adresse, init, false).catch((error: unknown) => {
    throw error instanceof GesperrtesZiel ? new Error("Die Adresse der Datei ist nicht öffentlich.") : error;
  });

/** Ob ein Name nur ins eigene Netz führt und das erlaubt ist; dort ist eine Verbindung ohne Verschlüsselung vertretbar */
export async function imEigenenNetz(host: string): Promise<boolean> {
  const ziel = await zielAufloesen(host).catch(() => null);
  return ziel !== null && "adressen" in ziel && ziel.adressen.length > 0 && ziel.adressen.every(blockedHost);
}
