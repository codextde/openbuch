import { blockedHost, hostAufgeloest, hostOf } from "../../oeffentliche-adresse.ts";

/*
 * Adressen der KI-Auslesung aus den Einstellungen: Sie kommen vom Inhaber, laufen aber auf gehosteten Instanzen in
 * einem fremden Auftrag. Öffentliche Adressen sind erlaubt; lokale, private und Metadaten-Ziele nicht (oeffentliche-adresse.ts).
 * Lokales Ollama richtet der Betreiber weiter über EXTRACTION_BASE_URL ein; dort prüft Haben nicht.
 */

export { blockedHost };

/** Was gegen die Adresse spricht; null heißt erlaubt. betterAuthUrl sperrt Haben selbst. */
export function endpointBlockedReason(url: URL, betterAuthUrl?: string): string | null {
  if (blockedHost(hostOf(url))) return "Die Adresse zeigt auf ein lokales oder internes Netz. Bitte eine öffentlich erreichbare Adresse eintragen.";
  if (betterAuthUrl) {
    try {
      if (new URL(betterAuthUrl).hostname.toLowerCase().replace(/\.+$/, "") === hostOf(url))
        return "Die Adresse zeigt auf Haben selbst. Bitte eine andere Adresse eintragen.";
    } catch {
      // ungültige BETTER_AUTH_URL: der Start prüft sie bereits
    }
  }
  return null;
}

/** Beim Abruf zusätzlich: löst der Host auf eine private Adresse (oder gar nicht) auf, gilt er als gesperrt */
export async function endpointAllowedAtFetch(endpoint: string, betterAuthUrl?: string): Promise<string | null> {
  const url = new URL(endpoint);
  const reason = endpointBlockedReason(url, betterAuthUrl);
  if (reason) return reason;
  const ziel = await hostAufgeloest(hostOf(url));
  if (ziel === "intern") return "Die Adresse löst auf ein lokales oder internes Netz auf. Bitte eine öffentlich erreichbare Adresse eintragen.";
  // Fail-closed: ohne Auflösung kein Abruf an eine Adresse, deren Ziel unbekannt ist
  return ziel === "unbekannt" ? "Die Adresse konnte nicht aufgelöst werden. Bitte eine öffentlich erreichbare Adresse eintragen." : null;
}
